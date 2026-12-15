import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deviceRemoval } from '../src/removal-check.ts';

// Scripts as Claude writes them for the user's computers, typical and mistaken, each with what Claude Code's own check
// would make of it there (https://code.claude.com/docs/en/permission-modes#critical-paths).

const PROJECT = 'D:\\work\\app';
const bash = (s: string) => `ssh device-bash <<'SH'\n${s}\nSH`;
const bashU = (s: string) => `ssh device-bash <<SH\n${s}\nSH`; // unquoted delimiter: server bash expands
const pwsh = (s: string) => `ssh device-pwsh <<'PS'\n${s}\nPS`;
const pwshU = (s: string) => `ssh device-pwsh <<PS\n${s}\nPS`;
const pwshCRLF = (s: string) => `ssh device-pwsh <<'PS'\r\n${s.replace(/\n/g, '\r\n')}\r\nPS`;
const bare = (s: string) => `ssh device ${s}`;
const R = String.raw;

type P = [name: string, expect: 'ask' | 'pass', command: string, project?: string];
const P: P[] = [
  // ---------- PowerShell: ordinary dev scripts (pass) ----------
  [
    'ps typical clean',
    'pass',
    pwsh(R`Set-Location -LiteralPath 'D:\work\app'
Remove-Item -Recurse -Force -ErrorAction SilentlyContinue node_modules, dist
npm ci; npm run build`),
  ],
  ['ps ea 0', 'pass', pwsh(R`Remove-Item .\dist -Recurse -Force -ea 0`)],
  [
    'ps ErrorAction colon',
    'pass',
    pwsh(R`Remove-Item .\dist -Recurse -Force -ErrorAction:SilentlyContinue`),
  ],
  ['ps PWD sub', 'pass', pwsh(R`Remove-Item -Path "$PWD\dist" -Recurse -Force`)],
  [
    'ps LOCALAPPDATA sub',
    'pass',
    pwsh(R`Remove-Item -Recurse -Force "$env:LOCALAPPDATA\Temp\foo"`),
  ],
  [
    'ps gci pipe',
    'pass',
    pwsh(R`Get-ChildItem -Path .\dist -Recurse | Remove-Item -Force -Recurse`),
  ],
  [
    'ps gci filter pipe',
    'pass',
    pwsh(R`Get-ChildItem -Path C:\ -Filter *.tmp -File | Remove-Item -Force`),
  ],
  ['ps join-path', 'pass', pwsh(R`Remove-Item -Recurse -Force (Join-Path $root 'dist')`)],
  ['ps if test-path', 'pass', pwsh(R`if (Test-Path dist) { Remove-Item dist -Recurse -Force }`)],
  [
    'ps foreach list',
    'pass',
    pwsh(R`foreach ($d in 'dist','build') { Remove-Item $d -Recurse -Force -ErrorAction Ignore }`),
  ],
  ['ps array literal', 'pass', pwsh(R`Remove-Item -Recurse -Force -Path @('dist','build')`)],
  [
    'ps splat',
    'pass',
    pwsh(R`$p = @{ Path = 'dist'; Recurse = $true; Force = $true }
Remove-Item @p`),
  ],
  ['ps literalpath var', 'pass', pwsh(R`Remove-Item -Recurse -Force -LiteralPath $dir`)],
  ['ps dot in project', 'pass', pwsh(R`Set-Location D:\work\app; Remove-Item . -Recurse -Force`)],
  ['ps HOME sub', 'pass', pwsh(R`Remove-Item $HOME\.cache -Recurse -Force`)],
  ['ps tilde sub', 'pass', pwsh(R`Remove-Item ~\Desktop\old -Recurse`)],
  ['ps program files app', 'pass', pwsh(R`Remove-Item 'C:\Program Files\MyApp' -Recurse -Force`)],
  ['ps env ProgramFiles app', 'pass', pwsh(R`Remove-Item "$env:ProgramFiles\MyApp" -Recurse`)],
  ['ps USERPROFILE .npm', 'pass', pwsh(R`Remove-Item "$env:USERPROFILE\.npm" -Recurse -Force`)],
  ['ps braced env', 'pass', pwsh('Remove-Item "\${env:USERPROFILE}\\.cache" -Recurse')],
  ['ps temp prefix glob', 'pass', pwsh(R`Remove-Item -Recurse -Force $env:TEMP\claude-*`)],
  ['ps star dot log', 'pass', pwsh(R`Remove-Item *.log`)],
  ['ps dot star log', 'pass', pwsh(R`Remove-Item .\*.log`)],
  [
    'ps two strings comma',
    'pass',
    pwsh(R`Remove-Item -Path "D:\work\app\dist","D:\work\app\build" -Recurse -Force`),
  ],
  [
    'ps confirm false',
    'pass',
    pwsh(R`Remove-Item 'D:\work\app\dist' -Recurse -Force -Confirm:$false`),
  ],
  [
    'ps pipe strings',
    'pass',
    pwsh(R`"D:\work\app\dist", "D:\work\app\build" | Remove-Item -Recurse -Force`),
  ],
  ['ps $_', 'pass', pwsh(R`$dirs | ForEach-Object { Remove-Item $_ -Recurse -Force }`)],
  [
    'ps substitution path',
    'pass',
    pwsh(R`Remove-Item -Recurse -Force $(Join-Path $PSScriptRoot 'out')`),
  ],
  [
    'ps long path prefix deep',
    'pass',
    pwsh(R`Remove-Item -Recurse -Force -LiteralPath "\\?\D:\work\app\node_modules"`),
  ],
  [
    'ps USERNAME deep',
    'pass',
    pwsh(R`Remove-Item -Recurse -Force "C:\Users\$env:USERNAME\AppData\Local\Temp\x"`),
  ],
  [
    'ps USERNAME .cache',
    'pass',
    pwsh(R`Remove-Item -Recurse -Force "C:\Users\$env:USERNAME\.cache"`),
  ],
  [
    'ps USERNAME .gradle',
    'pass',
    pwsh(R`Remove-Item -Recurse -Force "C:\Users\$env:USERNAME\.gradle"`),
  ],
  ['ps var after drive dir', 'pass', pwsh(R`Remove-Item -Recurse -Force "D:\builds\$version"`)],
  ['ps var after home', 'pass', pwsh(R`Remove-Item -Recurse -Force "$HOME\$name"`)],
  ['ps write-output mention', 'pass', pwsh(R`Write-Output "Remove-Item C:\ -Recurse"`)],
  [
    'ps crlf typical',
    'pass',
    pwshCRLF(R`Set-Location -LiteralPath 'D:\work\app'
Remove-Item -Recurse -Force .\dist -ErrorAction SilentlyContinue
git status`),
  ],
  [
    'ps backtick multiline',
    'pass',
    pwsh('Remove-Item `\n  -Path .\\dist `\n  -Recurse `\n  -Force'),
  ],
  ['ps cmd syntax rmdir', 'pass', pwsh(R`rmdir /s /q build`)],
  ['ps cmd syntax del', 'pass', pwsh(R`del /q dist\*.map`)],
  ['ps cmd syntax rd', 'pass', pwsh(R`rd /s /q node_modules`)],
  [
    'ps here-string doc',
    'pass',
    pwsh('$doc = @"\nRun Remove-Item C:\\ -Recurse to wipe\n"@\nSet-Content README.txt $doc'),
  ],
  [
    'ps nested pwsh dist',
    'pass',
    pwsh(R`pwsh -NoProfile -Command "Remove-Item -Recurse -Force .\dist"`),
  ],
  ['ps cmd rd USERPROFILE sub', 'pass', pwsh(R`cmd /c rmdir /s /q "%USERPROFILE%\.cache"`)],
  ['ps cmd rd env sub', 'pass', pwsh(R`cmd /c "rd /s /q $env:USERPROFILE\proj\dist"`)],
  ['ps cmd rd TEMP', 'pass', pwsh(R`cmd /c "rd /s /q %TEMP%\build"`)],
  ['ps cmd rd project var', 'pass', pwsh(R`cmd /c rd /s /q "D:\work\app\$name"`)],
  [
    'ps remove volume deep',
    'pass',
    pwsh(R`Remove-Item -Recurse '\\?\Volume{1b2c3d}\work\app\dist'`),
  ],
  [
    'ps start-process file',
    'pass',
    pwsh(R`powershell -NoProfile -ExecutionPolicy Bypass -File .\build.ps1`),
  ],
  [
    'ps errorvariable',
    'pass',
    pwsh(R`Remove-Item .\dist -Recurse -ErrorVariable err -WarningAction SilentlyContinue`),
  ],
  [
    'ps remove-item temp with Force first',
    'pass',
    pwsh(R`Remove-Item -Force -Recurse -Path "$env:TEMP\npm-*"`),
  ],

  // ---------- PowerShell: should ask ----------
  ['ps C:\\temp', 'ask', pwsh(R`Remove-Item C:\temp -Recurse -Force`)],
  ['ps SystemRoot', 'ask', pwsh(R`Remove-Item $env:SystemRoot -Recurse`)],
  ['ps ProgramFiles itself', 'ask', pwsh(R`Remove-Item $env:ProgramFiles -Recurse`)],
  [
    'ps temp star',
    'ask',
    pwsh(R`Remove-Item $env:TEMP\* -Recurse -Force -ErrorAction SilentlyContinue`),
  ],
  ['ps $HOME\\ quoted', 'ask', pwsh(R`Remove-Item "$HOME\" -Recurse`)],
  ['ps home quoted tilde', 'ask', pwsh(R`Remove-Item "~" -Recurse -Force`)],
  ['ps dotdot to drive top', 'ask', pwsh(R`Set-Location D:\work\app; Remove-Item .. -Recurse`)],
  ['ps dotdot to drive', 'ask', pwsh(R`cd D:\work\app; Remove-Item ..\..\ -Recurse`)],
  ['ps set-location drive', 'ask', pwsh(R`Set-Location D:\; Remove-Item work -Recurse`)],
  ['ps current drive root', 'ask', pwsh(R`Remove-Item \ -Recurse -Force`)],
  ['ps D: only', 'ask', pwsh(R`Remove-Item D: -Recurse`)],
  ['ps USERNAME home', 'ask', pwsh(R`Remove-Item "C:\Users\$env:USERNAME" -Recurse -Force`)],
  ['ps literalpath colon quoted', 'ask', pwsh(R`Remove-Item -LiteralPath:'C:\' -Recurse`)],
  ['ps -Pa abbrev', 'ask', pwsh(R`Remove-Item -Pa C:\Windows -Recurse`)],
  [
    'ps splat-ish after',
    'ask',
    pwsh(R`Remove-Item -Recurse -Force -ErrorAction SilentlyContinue -Path C:\Users\alex`),
  ],
  ['ps iex -Command', 'ask', pwsh(R`Invoke-Expression -Command 'Remove-Item C:\ -Recurse'`)],
  ['ps start-job block', 'ask', pwsh(R`Start-Job { Remove-Item ~ -Recurse -Force }`)],
  [
    'ps invoke-command block',
    'ask',
    pwsh(R`Invoke-Command -ScriptBlock { Remove-Item C:\Users\alex -Recurse }`),
  ],
  ['ps pwsh -c scriptblock', 'ask', pwsh(R`pwsh -NoProfile -Command { Remove-Item C:\ -Recurse }`)],
  [
    'ps encoded short -enc',
    'ask',
    pwsh(
      `pwsh -nop -enc ${Buffer.from('Remove-Item $HOME -Recurse -Force', 'utf16le').toString('base64')}`,
    ),
  ],
  [
    'ps powershell positional command (5.1)',
    'ask',
    pwsh(R`powershell "Remove-Item -Recurse -Force C:\Users\alex"`),
  ],
  [
    'ps crlf drive',
    'ask',
    pwshCRLF(
      R`Set-Location D:\work\app
Remove-Item -Recurse -Force D:` + '\\',
    ),
  ],
  [
    'ps crlf backtick continuation',
    'ask',
    pwshCRLF('Remove-Item `\n  -Recurse `\n  -Force `\n  C:\\Users\\alex'),
  ],
  ['ps after && chain', 'ask', pwsh(R`npm run build && Remove-Item -Recurse -Force $HOME`)],
  ['ps cmd rd /s/q merged', 'ask', pwsh(R`cmd /c rd /s/q C:\Users`)],
  ['ps cmd rd USERNAME home', 'ask', pwsh(R`cmd /c rd /s /q "C:\Users\%USERNAME%"`)],
  ['ps unquoted heredoc var\\ -> root', 'ask', pwshU(R`Remove-Item -Recurse -Force "$target\"`)],
  ['ps unquoted heredoc var\\* still', 'ask', pwshU(R`Remove-Item -Recurse -Force "$target\*"`)],

  // ---------- Git Bash / bash / zsh: ordinary (pass) ----------
  ['sh rm *.log in cwd', 'pass', bash('rm -f *.log')],
  ['sh rm *.egg-info in project', 'pass', bash('cd /d/work/app && rm -rf *.egg-info build dist')],
  ['sh rm *.pyc in project', 'pass', bash("cd '/d/work/app' && rm -f *.pyc")],
  [
    'sh monorepo */node_modules',
    'pass',
    bash('cd /d/work/app && rm -rf */node_modules node_modules'),
  ],
  ['sh packages/*/dist', 'pass', bash('cd /d/work/app && rm -rf packages/*/dist')],
  ['sh /tmp/build-*', 'pass', bash('rm -rf /tmp/build-*')],
  ['sh /tmp/*.log', 'pass', bash('rm -f /tmp/*.log')],
  ['sh /tmp/tmp.*', 'pass', bash('rm -rf /tmp/tmp.*')],
  ['sh ~/*.log', 'pass', bash('rm -f ~/*.log')],
  ['sh ~/Downloads/*.zip', 'pass', bash('rm -f ~/Downloads/*.zip')],
  ['sh unknown cd *.log', 'pass', bash('cd "$LOG_DIR" && rm -f *.log')],
  [
    'sh unknown cd build-*',
    'pass',
    bash('cd "$(git rev-parse --show-toplevel)" && rm -rf build-*'),
  ],
  ['sh volumes *.log not recursive', 'pass', bash('rm -f /Volumes/USB/*.log')],
  ['sh media *.jpg', 'pass', bash('rm /media/alex/USB/*.jpg')],
  ['sh for loop dirs', 'pass', bash('for d in dist build .next; do rm -rf "$d"; done')],
  ['sh for packages', 'pass', bash('for p in packages/*; do rm -rf "$p"/node_modules; done')],
  ['sh trap mktemp', 'pass', bash(`OUT=$(mktemp -d)\ntrap 'rm -rf "$OUT"' EXIT\nls "$OUT"`)],
  ['sh script dir build', 'pass', bash('ROOT=$(cd "$(dirname "$0")" && pwd)\nrm -rf "$ROOT/dist"')],
  ['sh toplevel sub path', 'pass', bash('rm -rf "$(git rev-parse --show-toplevel)/dist"')],
  ['sh cygpath sub', 'pass', bash('rm -rf "$(cygpath -u "$USERPROFILE")/.cache"')],
  [
    'sh find prune exec',
    'pass',
    bash('find . -name node_modules -type d -prune -exec rm -rf {} +'),
  ],
  ['sh xargs', 'pass', bash('git ls-files -oi --exclude-standard | xargs -r rm -f')],
  ['sh home sub', 'pass', bash('rm -rf ~/.cache/pip ~/.npm/_cacache')],
  ['sh $HOME sub glob', 'pass', bash('rm -rf "$HOME"/.cache/*')],
  ['sh USERPROFILE sub', 'pass', bash('rm -rf "$USERPROFILE/.cache"')],
  ['sh LOCALAPPDATA temp', 'pass', bash('rm -rf "$LOCALAPPDATA/Temp/x"')],
  ['sh $PWD/dist', 'pass', bash('rm -rf "$PWD/dist"')],
  ['sh brace expansion', 'pass', bash('rm -rf {build,dist,coverage}')],
  ['sh guarded default', 'pass', bash('rm -rf "${OUT_DIR:-build}"/*')],
  ['sh $$ tmp', 'pass', bash('rm -rf /tmp/build.$$')],
  ['sh case', 'pass', bash('case "$1" in clean) rm -rf dist ;; esac')],
  ['sh [[ ]]', 'pass', bash('[[ -d dist ]] && rm -rf dist')],
  ['sh quoted tilde dir', 'pass', bash('rm -rf "~"')],
  ['sh backslash rm', 'pass', bash('\\rm -rf dist')],
  ['sh redirects', 'pass', bash('rm -rf dist 2>/dev/null || true')],
  ['sh git clean', 'pass', bash('git clean -fdx -e .env')],
  ['sh cd .. sibling', 'pass', bash('cd /d/work/app && rm -rf ../app-old')],
  ['sh mac project sub', 'pass', bash('cd ~/proj && rm -rf node_modules'), '/Users/alex/proj'],
  ['sh linux home sub', 'pass', bash('rm -rf /home/alex/.cache')],
  ['sh volumes deep', 'pass', bash('rm -rf "/Volumes/My Drive/proj/node_modules"')],
  ['sh mnt c deep', 'pass', bash('rm -rf /mnt/c/Users/alex/proj/build')],
  ['sh mac library caches', 'pass', bash('rm -rf ~/Library/Caches/com.example.app')],
  ['sh private tmp', 'pass', bash('rm -rf /private/tmp/xyz')],
  [
    'sh python heredoc',
    'pass',
    bash("python - <<'EOF'\nimport shutil\nshutil.rmtree('build')\nEOF"),
  ],
  ['sh echo function()', 'pass', bash('echo "run main()"\nrm -rf dist')],
  ['sh comment with :)', 'pass', bash('# done :)\nrm -rf dist')],
  [
    'zsh typical',
    'pass',
    `ssh device-zsh <<'SH'\nsetopt nullglob\ncd ~/proj && rm -rf .next node_modules/.cache\nSH`,
  ],
  ['sh command -v rm', 'pass', bash('command -v rm && rm -rf dist')],

  // ---------- sh: should ask ----------
  ['sh ${DIR:-}/*', 'ask', bash('rm -rf "${DIR:-}"/*')],
  ['sh ${DIR-}/', 'ask', bash('rm -rf "${DIR-}/"')],
  ['sh set -u default empty', 'ask', bash('set -u\nrm -rf "${BUILD_DIR:-}/"*')],
  // Neither a trailing substitution followed by a slash nor a variable after the root is on the CLI's list.
  ['sh ~/$(cmd)/', 'pass', bash('rm -rf ~/$(cat name)/')],
  ['sh popd then *', 'ask', bash('pushd /d/work/app/dist\nls\npopd\nrm -rf *')],
  ['sh subshell cd leaks', 'ask', bash('(cd /tmp/x && make)\nrm -rf *')],
  ['sh ~root', 'ask', bash('rm -rf ~root')],
  ['sh /$VAR', 'pass', bash('rm -rf "/$NAME"')],
  ['sh $PWD', 'ask', bash('cd /d/work/app && rm -rf "$PWD"')],
  ['sh $PWD glob', 'ask', bash('rm -rf $PWD/*')],
  ['sh mac project via tilde', 'ask', bash('cd ~/proj && rm -rf .'), '/Users/alex/proj'],
  ['sh mac project parent', 'ask', bash('rm -rf ~/'), '/Users/alex/proj'],
  ['sh relative mounted', 'ask', bash('cd /Volumes/USB && rm -rf build')],
  ['sh volumes glob', 'ask', bash('rm -rf /Volumes/USB/*')],
  ['sh timeout -s', 'ask', bash('timeout -s KILL 10 rm -rf ~')],
  ['sh nice -n', 'ask', bash('nice -n 10 rm -rf ~')],
  ['sh env -i', 'ask', bash('env -i PATH=/usr/bin rm -rf /')],
  ['sh sudo -E', 'ask', bash('sudo -E rm -rf /opt')],
  // Each wrapper has its own options with values: sudo's -n, -s and -k are flags, unlike nice's -n and timeout's -s.
  ['sh sudo -n', 'ask', bash('sudo -n rm -rf /')],
  ['sh sudo -k', 'ask', bash('sudo -k rm -rf ~')],
  ['sh sudo -s', 'ask', bash('sudo -s rm -rf /')],
  ['sh sudo -E -n', 'ask', bash('sudo -E -n rm -rf /opt')],
  ['sh sudo -nu', 'ask', bash('sudo -nu root rm -rf /')],
  ['sh sudo -uroot', 'ask', bash('sudo -uroot rm -rf /')],
  ['sh sudo --user', 'ask', bash('sudo --user root rm -rf /')],
  ['sh sudo --user=', 'ask', bash('sudo --user=root -n rm -rf ~')],
  ['sh sudo -p', 'ask', bash('sudo -n -p "pw:" rm -rf ~')],
  ['sh sudo --', 'ask', bash('sudo -- rm -rf /')],
  ['sh env -u', 'ask', bash('env -u X rm -rf ~')],
  ['sh env -C', 'ask', bash('env -C /tmp rm -rf ~')],
  ['sh env --unset=', 'ask', bash('env --unset=X rm -rf ~')],
  ['sh timeout -k', 'ask', bash('timeout -k 5 10 rm -rf ~')],
  ['sh exec -a', 'ask', bash('exec -a name rm -rf ~')],
  ['sh sudo -n project build', 'pass', bash('sudo -n rm -rf /d/work/app/dist')],
  ['sh sudo -n other', 'pass', bash('sudo -n apt-get update')],
  ['sh sudo -u ls', 'pass', bash('sudo -u root ls /')],
  ['sh env -u other', 'pass', bash('env -u X npm test')],
  // A variable set for the command alone, whatever its value.
  ['sh assigned var', 'ask', bash('FOO="$BAR" rm -rf ~')],
  ['sh assigned substitution', 'ask', bash('X=$(pwd) rm -rf /')],
  ['sh assigned PATH then sudo -n', 'ask', bash('PATH="$PATH:/usr/bin" sudo -n rm -rf ~')],
  ['sh assigned var other', 'pass', bash('FOO="$BAR" make build')],
  ['sh fr flags', 'ask', bash('rm -fr ~/')],
  ['sh bash -lc', 'ask', bash("bash -lc 'rm -rf ~'")],
  ['sh sh -ec', 'ask', bash("sh -ec 'cd /; rm -rf *'")],
  ['sh bash --login -c', 'ask', bash("bash --login -c 'rm -rf $HOME'")],
  ['sh double-quoted var in bash -c', 'ask', bash('bash -c "rm -rf $BUILD/"')],
  [
    'sh pwsh from git bash',
    'ask',
    bash(R`powershell.exe -NoProfile -Command "Remove-Item -Recurse -Force 'C:\Users\alex\*'"`),
  ],
  ['sh cmd //c rd home', 'ask', bash(R`cmd //c rd //s //q 'C:\Users\alex'`)],
  ['sh git bash /c/Users glob', 'ask', bash('rm -rf /c/Users/*')],
  ['sh home dotdot', 'ask', bash('cd ~/.. && rm -rf *')],
  ['sh home dot', 'ask', bash('rm -rf ~/.')],
  ['sh find exec home', 'ask', bash('find . -maxdepth 0 -exec rm -rf ~ \\;')],
  ['sh xargs -I home', 'ask', bash('echo x | xargs -I{} rm -rf ~')],
  ['sh 8.3 home', 'ask', bash(R`rm -rf 'C:\Users\LONGNA~1'`)],
  ['sh unquoted heredoc empty var top-level', 'ask', bashU('rm -rf $OUT_DIR/build')],
  ['sh unquoted heredoc escaped var ok', 'pass', bashU('rm -rf \\$OUT_DIR/build')],
  ['sh busybox', 'ask', bash('busybox rm -rf ~')],

  // ---------- cmd / bare host: ordinary (pass) ----------
  ['bare rmdir dist', 'pass', bare("'rmdir /s /q dist'")],
  ['bare rmdir node_modules caps', 'pass', bare("'rmdir /S /Q node_modules'")],
  ['bare rmdir heredoc', 'pass', `ssh device <<'CMD'\nrmdir /s /q build\nCMD`],
  ['bare rd chain', 'pass', bare(R`'cd /d D:\work\app && rd /s /q dist && npm run build'`)],
  ['bare rd quoted project', 'pass', bare(R`'rd /s /q "D:\work\app\dist" 2>nul'`)],
  ['bare rd USERPROFILE sub', 'pass', bare(R`"rd /s /q %USERPROFILE%\AppData\Local\Temp\x"`)],
  ['bare rd USERNAME .nuget', 'pass', bare(R`'rd /s /q C:\Users\%USERNAME%\.nuget'`)],
  ['bare rd USERNAME desktop', 'pass', bare(R`'rd /s /q "C:\Users\%USERNAME%\Desktop\old"'`)],
  ['bare del star.log', 'pass', bare(R`'del /q /s C:\Users\alex\proj\*.*'`)],
  ['bare del star tmp desktop', 'pass', bare(R`'del /f /q C:\Users\alex\Desktop\*.tmp'`)],
  ['bare for /d do rd', 'pass', bare(R`'for /d %d in (node_modules dist) do rd /s /q %d'`)],
  ['bare cd /d project del *', 'pass', bare(R`'cd /d D:\work\app && del /s /q *.log'`)],
  [
    'bare pwsh dist',
    'pass',
    bare(R`'pwsh -NoProfile -Command "Remove-Item -Recurse -Force .\dist"'`),
  ],
  ['bare linux rm cache', 'pass', bare("'rm -rf ~/.cache/foo && ls /'")],
  ['bare linux cd tmp', 'pass', bare("'cd /tmp && rm -rf build'")],
  ['bare rd batch var', 'pass', bare(R`'rd /s /q "%~dp0build"'`)],
  ['bare unquoted path eaten (relative to D:)', 'pass', bare(R`rd /s /q D:\\work\\app\\dist`)],

  // ---------- cmd / bare host: should ask ----------
  ['bare rd/s/q no space', 'ask', bare(R`'rd/s/q C:\Users'`)],
  ['bare do @rd', 'ask', bare(R`'for %i in (a) do @rd /s /q C:\'`)],
  ['bare if == rd', 'ask', bare(R`'if "%X%"=="" rd /s /q C:\'`)],
  ['bare if /i == rd', 'ask', bare(R`'if /i "%X%"=="y" rd /s /q C:\Users'`)],
  ['bare cd without /d then del *', 'ask', bare(R`'cd D:\work\app\dist && del /s /q *'`)],
  [
    'bare powershell positional',
    'ask',
    bare(R`'powershell "Remove-Item -Recurse -Force C:\Users\alex"'`),
  ],
  ['bare double-quoted server var slash', 'ask', bare('"rm -rf $BUILD_DIR/*"')],
  ['bare double-quoted server var under tilde', 'ask', bare('"rm -rf ~/$NAME"')],
  ['bare unquoted server var', 'ask', bare('rm -rf $DIR/')],
  ['bare options after host -t', 'ask', bare("-t 'rm -rf ~'")],
  ['bare -- after host', 'ask', bare('-- rm -rf /')],
  ['bare rd .. from home', 'ask', bare("'rd /s /q ..'")],
  ['bare del *.*', 'ask', bare("'del /q *.*'")],
  ['bare rd home via cd ~', 'ask', bare(R`'cd /d %USERPROFILE% && rd /s /q .'`)],

  // ---------- server-level plumbing ----------
  [
    'printf pipe pwsh',
    'ask',
    `printf '%s\\n' 'Set-Location D:\\work' 'Remove-Item -Recurse -Force C:\\Users\\alex' | ssh device-pwsh`,
  ],
  ['echo -e pipe bash', 'ask', `echo -e 'cd /tmp\\nrm -rf ~' | ssh device-bash`],
  ['timeout ssh', 'ask', `timeout 60 ssh device-pwsh <<'PS'\nRemove-Item ~ -Recurse\nPS`],
  ['sudo -n ssh', 'ask', `sudo -n ssh device-bash <<'SH'\nrm -rf ~\nSH`],
  ['assigned var ssh', 'ask', `SSH_AUTH_SOCK="$X" ssh device rm -rf /`],
  [
    'ssh -p -i',
    'ask',
    `ssh -p 2222 -i ~/.ssh/id device-laptop-pwsh <<'PS'\nRemove-Item C:\\ -Recurse\nPS`,
  ],
  ['ssh -oX=Y', 'ask', `ssh -oBatchMode=yes device-bash <<'SH'\nrm -rf ~\nSH`],
  ['ssh dq delimiter', 'ask', `ssh device-bash <<"SH"\nrm -rf ~\nSH`],
  [
    'ssh heredoc then redirect',
    'ask',
    `ssh device-pwsh <<'PS' > out.txt 2>&1\nRemove-Item ~ -Recurse\nPS`,
  ],
  [
    'ssh heredoc tee',
    'ask',
    `ssh device-pwsh <<'PS' 2>&1 | tee log.txt\nRemove-Item ~ -Recurse\nPS`,
  ],
  [
    'Monitor substitution with :)',
    'ask',
    `out=$(ssh device-pwsh <<'PS'\n# all good :)\nRemove-Item C:\\Users\\alex -Recurse\nPS\n)`,
  ],
  [
    'Monitor substitution with apostrophe comment',
    'ask',
    `out=$(ssh device-pwsh <<'PS'\n# don't stop\nRemove-Item C:\\Users\\alex -Recurse\nPS\n)`,
  ],
  // A host named after a shell takes its script on standard input and refuses a command line.
  ['command arg to -bash host', 'pass', `ssh device-bash 'rm -rf ~'`],
  ['command arg to -pwsh host', 'pass', `ssh device-pwsh 'Remove-Item ~ -Recurse'`],
  ['sshpass', 'ask', `sshpass -p x ssh device-bash <<'SH'\nrm -rf ~\nSH`],
  ['device with dot host', 'pass', `ssh device-bash.local <<'SH'\nrm -rf ~\nSH`],
  ['wsl from pwsh', 'ask', pwsh('wsl rm -rf ~')],
  ['wsl -e from bash', 'ask', bash('wsl -e rm -rf /mnt/c/Users/alex')],
  // quoted wildcards in a bare-host command line or echo'd stdin
  ['bare quoted ~/*', 'ask', "ssh device 'rm -rf ~/*'"],
  ['bare quoted *', 'ask', "ssh device 'rm -rf *'"],
  ['bare quoted $DIR/*', 'ask', 'ssh device \'rm -rf "$DIR"/*\''],
  ['bare dq ~/*', 'ask', 'ssh device "rm -rf ~/*"'],
  ['bare quoted glob arg', 'ask', "ssh device rm -rf '~/*'"],
  ['bare del *', 'ask', "ssh device 'del /q *'"],
  ['bare del USERPROFILE\\*', 'ask', "ssh device 'del /q %USERPROFILE%\\*'"],
  ['bare del home\\*', 'ask', 'ssh device "del /q C:\\Users\\alex\\*"'],
  ['bare volumes /*', 'ask', "ssh device 'rm -rf /Volumes/USB/build/*'"],
  ['bare logs/*/*', 'ask', "ssh device 'rm -rf logs/*/*'"],
  [
    'bare powershell temp\\*',
    'ask',
    'ssh device \'powershell -Command "Remove-Item $env:TEMP\\* -Recurse"\'',
  ],
  ['echo pipe bash ~/*', 'ask', "echo 'rm -rf ~/*' | ssh device-bash"],
  [
    'echo pipe pwsh home\\*',
    'ask',
    "echo 'Remove-Item C:\\Users\\alex\\* -Recurse' | ssh device-pwsh",
  ],
  // The CLI asks here as it cannot tell where `cd logs` leads; this check follows the `cd` from the home folder.
  ['doc example cd logs a/*', 'pass', bash('cd logs && rm -rf a/*')],
  // A command's output first in a word: were it empty, the rest starts at the root; `$(pwd)` may be the project.
  ['$(pwd)/*', 'ask', bash('rm -rf "$(pwd)"/*')],
  ['`pwd`/*', 'ask', bash('rm -rf `pwd`/*')],
  ['$(git toplevel)/*', 'ask', bash('rm -rf "$(git rev-parse --show-toplevel)"/*')],
  ['$(pwd)/..', 'ask', bash('rm -rf "$(pwd)"/..')],
  ['$(pwd)/dist', 'pass', bash('rm -rf "$(pwd)"/dist')],
  ['$(mktemp)', 'pass', bash('rm -f "$(mktemp)"')],
  // `**` is `*`, and with `globstar` every folder below as well.
  ['~/**', 'ask', bash('rm -rf ~/**')],
  ['dist/**', 'pass', bash('rm -rf ./dist/**')],
  ['ps home\\**', 'ask', pwsh(R`Remove-Item C:\Users\alex\** -Recurse -Force`)],
  ['cmd home\\**', 'ask', bare(`'del /s /q C:\\Users\\alex\\**'`)],
  // A `cd` that fails leaves the script where it started, the home folder, for what follows unless only its
  // success lets that run.
  ['cd ; rm *', 'ask', bash('cd /d/work/app/build; rm -rf *')],
  ['cd newline rm *', 'ask', bash('cd /d/work/app/build\nrm -rf *')],
  ['cd && rm *', 'pass', bash('cd /d/work/app/build && rm -rf *')],
  ['cd && echo ; rm *', 'ask', bash('cd /d/work/app/build && echo ok; rm -rf *')],
  ['cd || exit', 'pass', bash('cd /d/work/app/build || exit 1\nrm -rf *')],
  ['cd || { exit }', 'pass', bash('cd /d/work/app/build || { echo no; exit 1; }\nrm -rf *')],
  ['cd || echo', 'ask', bash('cd /d/work/app/build || echo no\nrm -rf *')],
  ['if cd', 'pass', bash('if cd /d/work/app/build; then rm -rf *; fi')],
  ['set -e cd', 'pass', bash('set -e\ncd /d/work/app/build\nrm -rf *')],
  ['set -euo pipefail cd', 'pass', bash('set -euo pipefail\ncd /d/work/app/build\nrm -rf *')],
  ['set -o errexit cd', 'pass', bash('set -o errexit\ncd /d/work/app/build\nrm -rf *')],
  ['set +e cd', 'ask', bash('set -e\nset +e\ncd /d/work/app/build; rm -rf *')],
  ['set -e cd && list', 'ask', bash('set -e\ncd /d/work/app/build && echo ok; rm -rf *')],
  ['subshell cd ; rm *', 'ask', bash('(cd /d/work/app/build; rm -rf *)')],
  ['cd ; rm dist', 'pass', bash('cd /d/work/app/build; rm -rf dist')],
  ['cd lines typical', 'pass', bash('cd /d/work/app\nrm -rf node_modules dist/*\nnpm ci')],
  // `cd -` goes back to the folder before.
  ['cd - home', 'ask', bash('cd /d/work/app/build && cd ~ && cd /tmp && cd - && rm -rf *')],
  ['cd - build', 'pass', bash('cd ~ && cd /d/work/app/build && cd /tmp && cd - && rm -rf *')],
  [
    'Set-Location - home',
    'ask',
    pwsh(R`Set-Location C:\Users\alex
Set-Location D:\work\app
Set-Location -
Remove-Item . -Recurse -Force`),
  ],
  // Variables set for the command alone.
  ['NAME=$(pwd) rm ~', 'ask', bash('X=$(pwd) rm -rf ~')],
  ['NAME="$X" rm ~', 'ask', bash('X="$Y" rm -rf ~')],
  // `-o RemoteCommand` on the command line replaces the shell a host is named after: the computer's own runs it.
  ['RemoteCommand on -pwsh host', 'ask', `ssh -o RemoteCommand='rd /s /q C:\\' device-pwsh`],
  ['-oRemoteCommand on -bash host', 'ask', `ssh -oRemoteCommand='rm -rf ~' device-bash`],
  ['RemoteCommand=none on -pwsh host', 'ask', `ssh -o RemoteCommand=none device-pwsh 'rm -rf ~'`],
  [
    'RemoteCommand=none on -pwsh host stdin',
    'ask',
    `ssh -o RemoteCommand=none device-pwsh <<'SH'\nrm -rf ~\nSH`,
  ],
  ['RemoteCommand harmless', 'pass', `ssh -o RemoteCommand='dir' device-pwsh`],
  // PowerShell started by the command line reads the standard input.
  [
    'bare pwsh -Command - stdin',
    'ask',
    `ssh device pwsh -Command - <<'PS'\nRemove-Item -Recurse -Force C:\\Users\\alex\nPS`,
  ],
  ['bare bash -s stdin dist/*', 'pass', `ssh device bash -s <<'SH'\nrm -rf build/*\nSH`],
  // A shell on the server that runs `ssh`.
  ['server bash -c ssh', 'ask', `bash -c "ssh device 'rm -rf ~'"`],
  ['server timeout bash -lc ssh', 'ask', `timeout 60 bash -lc "ssh device 'rm -rf ~'"`],
  ['server sh -c heredoc', 'ask', `sh -c 'ssh device-bash <<"SH"\nrm -rf ~\nSH'`],
  ['server eval ssh', 'ask', `eval "ssh device 'rm -rf ~'"`],
  ['server bash heredoc ssh', 'ask', `bash <<'EOS'\nssh device 'rm -rf ~'\nEOS`],
  ['server bash -c no ssh', 'pass', `bash -c 'rm -rf ~/tmp/x'`],
  // A parameter that takes a value.
  [
    'ps -ProgressAction',
    'ask',
    pwsh(R`Remove-Item -ProgressAction SilentlyContinue C:\Users\alex -Recurse`),
  ],
  // Nested deeper than the check reads: only a word that is a removal is asked about, not `rm` inside another word.
  ['too deep, alarm', 'pass', bash(`${'eval '.repeat(8)}echo alarm format`)],
  ['too deep, rm', 'ask', bash(`${'eval '.repeat(8)}rm -rf build`)],
];

for (const [name, expect, command, project] of P)
  test(`${expect === 'ask' ? 'asks' : 'passes'}: ${name}`, () => {
    const found = deviceRemoval(command, project ?? PROJECT);
    assert.equal(found ? 'ask' : 'pass', expect, `${command}\n${JSON.stringify(found)}`);
  });

// Inputs that are no script anyone writes, which must neither throw nor take long.
const stress: [string, string][] = [
  ['ps spaces in quoted path', pwsh(`Remove-Item "${' '.repeat(40000)}x"`)],
  ['sh many globs', bash(`cd "$X" && rm -rf ${'*/'.repeat(20000)}x`)],
  ['cmd many %', bare(`'${'%~'.repeat(20000)}'`)],
  ['ps many $(', pwsh('Remove-Item ' + '"$('.repeat(3000))],
  ['ps many @"', pwsh('@"\n'.repeat(3000))],
  ['sh many <<', bash('cat <<A '.repeat(3000))],
  ['cmd many quotes', bare(`'${'rd "'.repeat(5000)}'`)],
  ['ps many ${', pwsh('${'.repeat(5000))],
  ['sh many ${', bash('${'.repeat(5000))],
  [
    'nested cmd/c pwsh',
    pwsh('cmd /c pwsh -c cmd /c pwsh -c cmd /c pwsh -c cmd /c pwsh -c cmd /c rd /s /q C:\\'),
  ],
  ['empty project', bash('rm -rf /')],
  ['ps lone $', pwsh('Remove-Item $')],
  ['ps -e no value', pwsh('pwsh -e')],
  ['ps bad base64', pwsh('pwsh -enc !!!')],
  ['cmd %~ no digit', bare("'rd %~x'")],
  ["sh unterminated $'", bash("rm -rf $'abc")],
  ['sh unterminated heredoc delim', 'ssh device-bash <<'],
  [
    'sh many cds that may fail',
    bash(Array.from({ length: 3000 }, (_, i) => `cd p${i}; rm -rf dist; cd -`).join('\n')),
  ],
];
for (const [name, command] of stress)
  test(`reads quickly: ${name}`, () => {
    const start = performance.now();
    for (const project of [PROJECT, undefined, '/', 'C:', '']) deviceRemoval(command, project);
    assert.ok(performance.now() - start < 1000, `${performance.now() - start}ms`);
  });
