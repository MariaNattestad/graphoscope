import { replaceState } from '$app/navigation';
import { page } from '$app/state';

/**
 * Keep the address bar in step with the view without a navigation: no reload
 * and no history entry. Through SvelteKit's own replaceState, so its router
 * knows the URL changed (calling history.replaceState directly trips its
 * warning and can be undone by the router). Before the router has started it
 * throws; then the browser's own call does the same job.
 */
export function replaceUrlState(url: string): void {
	try {
		replaceState(url, page.state);
	} catch {
		window.history.replaceState(window.history.state, '', url);
	}
}
