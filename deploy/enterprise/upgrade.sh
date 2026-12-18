# Sourced by install-admin.sh after validating the host and installation paths.
# Never pull into a user's working tree. Build an immutable snapshot of its upstream.
upgrade_source() {
  local remote tracking target source current changes cleanup status
  local -a git_cmd=(git)
  if [[ -n ${SUDO_USER:-} && $SUDO_USER != root ]]; then git_cmd=(sudo -H -u "$SUDO_USER" git); fi
  remote=$("${git_cmd[@]}" for-each-ref --format='%(upstream:remotename)' "$("${git_cmd[@]}" symbolic-ref -q HEAD)")
  tracking=$("${git_cmd[@]}" rev-parse --symbolic-full-name '@{upstream}') || fail_install '没有可用的上游分支。请检查 Git 或指定 --local。'
  [[ -n $remote && $tracking == refs/remotes/* ]] || fail_install '没有远程跟踪分支，可指定 --local 使用当前源码。'
  changes=$("${git_cmd[@]}" status --porcelain --untracked-files=normal)
  [[ -z $changes ]] || fail_install '源码目录有改动。请先保存改动，或指定 --local 使用本地版本。'
  printf '正在检查升级分支 %s…\n' "$tracking"
  "${git_cmd[@]}" fetch --no-tags -- "$remote"
  target=$("${git_cmd[@]}" rev-parse --verify "$tracking^{commit}")
  "${git_cmd[@]}" merge-base --is-ancestor HEAD "$target" || fail_install '上游与当前版本分叉，已停止升级。'
  if [[ -f $app/current/revision ]]; then
    current=$(cat "$app/current/revision")
    if [[ $current =~ ^[0-9a-f]{40}$ ]]; then
      "${git_cmd[@]}" merge-base --is-ancestor "$current" "$target" || fail_install '目标不是已安装版本的后继提交。'
      [[ $current != "$target" ]] || printf '已安装上游最新提交 %s，将按同一版本重新安装。\n' "$target"
    else
      # A --local install records no commit, so a downgrade cannot be detected here.
      printf '当前版本来自本地源码（%s），无法确认上游提交更新，请自行核对后再继续。\n' "$current" >&2
    fi
  fi
  source=$(mktemp -d "$app/source.XXXXXXXX")
  # EXIT can run after Bash has discarded the function's local variables.
  printf -v cleanup 'rm -rf -- %q' "$source"
  trap "$cleanup" EXIT
  "${git_cmd[@]}" archive "$target" | tar -xf - -C "$source"
  [[ -f $source/deploy/enterprise/install-admin.sh ]] || fail_install '目标分支不含企业后台安装脚本。'
  printf '使用上游提交 %s 构建。\n' "$target"
  printf '%s\n' "$target" > "$source/.cctun-revision"
  bash "$source/deploy/enterprise/install-admin.sh" --local "$@" || {
    status=$?
    printf '升级脚本执行失败（退出码 %s），请检查上方日志。\n' "$status" >&2
    return "$status"
  }
  rm -rf -- "$source"
  trap - EXIT
}

activate_release() {
  ln -s "$1" "$app/.current.$$"
  mv -Tf "$app/.current.$$" "$app/current"
}

# The lock directory names its owner (pid, boot id). A lock whose owner exited or that
# predates this boot is left over from a crash and must not block upgrades forever.
clear_stale_lock() {
  local pid='' boot='' current=''
  [[ -f $1/owner ]] || return 0
  { IFS= read -r pid; IFS= read -r boot; } < "$1/owner" || true
  [[ $pid =~ ^[1-9][0-9]*$ ]] || return 0
  current=$(cat /proc/sys/kernel/random/boot_id 2>/dev/null || true)
  if [[ -n $boot && -n $current && $boot != "$current" ]] || ! kill -0 "$pid" 2>/dev/null; then
    printf '清理已退出进程 %s 留下的锁 %s。\n' "$pid" "$1"
    rm -rf -- "$1"
  fi
}

# Always stop before copying SQLite, including its WAL, and before snapshotting PG.
backup_admin() {
  install -d -m 700 "$app/backups"
  backup=$(mktemp -d "$app/backups/$(date -u +%Y%m%dT%H%M%SZ).XXXXXXXX")
  printf '备份目录 %s\n' "$backup"
  mkdir "$backup/config" "$backup/units"
  printf '%s\n' "$previous" > "$backup/release"
  printf '%s\n' "$previous_image" > "$backup/image"
  local item
  for item in "${units[@]}"; do
    if [[ -f $unit_dir/$item ]]; then cp -p "$unit_dir/$item" "$backup/units/"; fi
  done
  if systemctl is-active --quiet cctun-admin.service; then was_active=yes; fi
  if systemctl is-enabled --quiet cctun-admin.service; then was_enabled=yes; fi
  if systemctl is-enabled --quiet cctun-admin-renew.timer; then timer_enabled=yes; fi
  if systemctl is-active --quiet cctun-admin-renew.timer; then timer_active=yes; fi
  clear_stale_lock "$data/team.json.edit-lock"
  clear_stale_lock "$data/.lock"
  if [[ -e $data/team.json.edit-lock || -e $data/.lock ]]; then fail_install '员工清单或容器正在操作，请稍后重试。'; fi
  mkdir "$data/team.json.edit-lock"
  locked=yes
  printf '%s\n%s\n\n' "$$" "$(cat /proc/sys/kernel/random/boot_id 2>/dev/null || true)" > "$data/team.json.edit-lock/owner"
  interrupted=yes
  systemctl stop cctun-admin.service
  for item in team.json team.json.console.sqlite{,-wal,-shm,-journal} postgres.json .postgres-password .admin-tls .admin-acme .ssh-nodes .proxy-secrets keys; do
    if [[ -e $data/$item ]]; then cp -a "$data/$item" "$backup/config/"; fi
  done
  if [[ -f $data/postgres.json ]]; then
    local backend=postgres
    if [[ ! -f $previous/deploy/enterprise/postgres.mjs && -f $data/team.json.console.sqlite ]]; then backend=sqlite; fi
    node "$db_tool" backup "$data" "$backup/console.dump" "$backend"
  fi
  touch "$backup/complete"
}

admin_healthy() {
  [[ -s $address ]] && systemctl is-active --quiet cctun-admin.service &&
    curl --noproxy '*' --resolve "$domain:17890:127.0.0.1" --cacert "$data/.admin-tls/fullchain.pem" -fsS --max-time 2 "https://$domain:17890/entry" | grep -q '"console":true'
}

rollback_admin() {
  local item failed=no
  printf '%s\n' '升级未完成，正在恢复之前的服务。' >&2
  if [[ $publishing == yes ]]; then
    systemctl stop cctun-admin.service || failed=yes
    systemctl disable --now cctun-admin-renew.timer >/dev/null 2>&1 || true
    if [[ -n $previous_image ]]; then docker tag "$previous_image" cc-tunnel:enterprise || failed=yes; fi
    if [[ -n $previous ]]; then
      activate_release "$previous" || failed=yes
      for item in "${units[@]}"; do
        if [[ -f $backup/units/$item ]]; then install -m 644 "$backup/units/$item" "$unit_dir/$item" || failed=yes
        else rm -f -- "$unit_dir/$item" || failed=yes; fi
      done
      systemctl daemon-reload || failed=yes
      if [[ $was_enabled == no ]]; then systemctl disable cctun-admin.service || failed=yes; fi
      if [[ $timer_enabled == yes ]]; then systemctl enable cctun-admin-renew.timer || failed=yes; fi
      if [[ $timer_active == yes ]]; then systemctl start cctun-admin-renew.timer || failed=yes; fi
    else
      # First install: nothing to go back to. Remove the units too, or the next boot starts a
      # half-installed service from a release that no longer exists.
      systemctl disable cctun-admin.service || true
      for item in "${units[@]}"; do rm -f -- "$unit_dir/$item" || failed=yes; done
      systemctl daemon-reload || failed=yes
      if [[ -L $app/current ]]; then unlink "$app/current"; fi
    fi
    if [[ -n $tls_backup && -d $tls_backup ]]; then
      if [[ -d $data/.admin-tls ]]; then mv "$data/.admin-tls" "$pending.failed" || failed=yes; fi
      mv "$tls_backup" "$data/.admin-tls" || failed=yes
    fi
    if [[ -n $backup && -s $backup/rollout.json ]]; then node "$upgrade_tool" rollback "$data" "$backup" || failed=yes; fi
  fi
  if [[ $was_active == yes ]]; then
    systemctl start cctun-admin.service && systemctl is-active --quiet cctun-admin.service || failed=yes
  fi
  if [[ $failed == yes ]]; then printf '回滚未完全成功，请检查服务及备份 %s\n' "$backup" >&2; fi
}
