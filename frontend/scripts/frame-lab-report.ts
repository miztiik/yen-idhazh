/** What does the site change in a committed small-model report before serving it? */
import { createHash } from 'node:crypto';

// The one script a served report runs, allowed by its hash: it reads and keeps the site's theme choice.
const THEME_SCRIPT = `(()=>{const key='idhazh:theme',root=document.documentElement;
const show=(theme)=>{root.dataset.theme=theme;root.style.colorScheme=theme};
let saved;try{saved=localStorage.getItem(key)}catch{}show(saved==='light'?'light':'dark');
addEventListener('click',(event)=>{if(!event.target.closest('[data-theme-toggle]'))return;
show(root.dataset.theme==='dark'?'light':'dark');try{localStorage.setItem(key,root.dataset.theme)}catch{}})})();`;

const OWN_MENU = /<nav id="site-menu"[\s\S]*?<\/nav>/;
const POLICY = /(<meta http-equiv="Content-Security-Policy" content="default-src 'none';)([^>]*>)/;

/** Give a report the site's menu in place of its own, and let the theme switch in it work; null when it lacks either mark. */
export function frameLabReport(html: string, menu: string): string | null {
	if (!OWN_MENU.test(html) || !POLICY.test(html)) return null;
	const hash = createHash('sha256').update(THEME_SCRIPT, 'utf8').digest('base64');
	return html
		.replace(OWN_MENU, () => menu)
		.replace(POLICY, (_, open: string, rest: string) => `${open} script-src 'sha256-${hash}';${rest}<script>${THEME_SCRIPT}</script>`);
}
