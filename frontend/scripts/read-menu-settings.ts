/** Which of the reader's settings does a static page's menu need? */
import { iconsConfig, thinkleSettings, uiConfig } from '../src/lib/server/config';
import type { MenuSettings } from './render-site-menu';

export function readMenuSettings(): MenuSettings {
	const { show_to_readers, drawing, drawing_size, icon_crop } = thinkleSettings();
	return {
		chatName: uiConfig().chat_name,
		thinkle: show_to_readers ? { drawing, drawing_size, icon_crop } : null,
		strokePx: iconsConfig().stroke_px
	};
}
