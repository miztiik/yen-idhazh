/** How does browser validation avoid runtime-generated JavaScript? */
import { config } from 'zod';

export function configureBrowserValidation(): void {
	// A caught compiler probe still raises a browser security-policy violation.
	config({ jitless: true });
}

configureBrowserValidation();
