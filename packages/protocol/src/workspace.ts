import { z } from 'zod';

// Public enrolment details only. Never include the outbound proxy URL or model credentials.
export const workspaceIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,30}[a-z0-9]$/);
export const workspaceSchema = z
  .object({
    id: workspaceIdSchema,
    mode: z.enum(['terminal', 'api-key']),
    network: z.enum(['direct', 'proxy']),
    browserProxy: z
      .string()
      .regex(/^[\p{L}\p{N} _.-]{1,64}$/u)
      .optional(),
  })
  .strict();
export type Workspace = z.infer<typeof workspaceSchema>;

export const workspaceNetworkSchema = z.discriminatedUnion('status', [
  z.strictObject({
    status: z.literal('reachable'),
    http: z.int().min(100).max(599),
    checkedAt: z.int().nonnegative(),
  }),
  z.strictObject({
    status: z.literal('failed'),
    stage: z.enum([
      'proxy-auth',
      'proxy-refused',
      'proxy-dns',
      'dns',
      'connect',
      'timeout',
      'tls',
      'certificate',
      'check',
    ]),
    checkedAt: z.int().nonnegative(),
  }),
]);
export type WorkspaceNetwork = z.infer<typeof workspaceNetworkSchema>;
