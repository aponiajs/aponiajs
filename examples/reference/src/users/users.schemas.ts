import { z } from "zod";

/**
 * The schemas the reference application's routes declare. They live in a
 * leaf module that imports only `zod`, so a generated route map can name
 * them without pulling in the controllers — or the Bun-only infrastructure
 * the controllers import.
 */
export const Login = z.object({ email: z.email(), password: z.string().min(1) });

export const CreateUser = z.object({
  email: z.email(),
  name: z.string().min(1),
  password: z.string().min(8),
  roles: z.array(z.string().min(1)).optional(),
});
