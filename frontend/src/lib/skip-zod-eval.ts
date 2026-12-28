/** How does zod check values on pages whose policy forbids eval? */
import { config } from 'zod/v4/core';

// The policy keeps zod's compiled checks off anyway; not trying them stops the browser reporting the attempt.
config({ jitless: true });
