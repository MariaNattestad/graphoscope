// Tooltips that come up at once. The browser's own (the `title` attribute) wait
// about a second, which is too long for a column of icon buttons whose only name
// is the tooltip. `use:tips={selector}` on a container takes over the `title` of
// every matching element inside it and shows it beside the element after a short
// pause; with one already up, the next is immediate.

const SHOW_AFTER_MS = 120;
/** Moving from one button to the next within this long skips the pause. */
const WARM_MS = 600;

let tipEl: HTMLDivElement | null = null;
let lastHidden = 0;

function box(): HTMLDivElement {
	if (!tipEl) {
		tipEl = document.createElement('div');
		tipEl.setAttribute('role', 'tooltip');
		Object.assign(tipEl.style, {
			position: 'fixed',
			zIndex: '2000',
			maxWidth: '300px',
			padding: '5px 8px',
			font: '500 12px/1.35 system-ui, -apple-system, "Segoe UI", sans-serif',
			color: '#f3f4f6',
			background: '#1f2937',
			border: '1px solid rgba(255,255,255,0.14)',
			borderRadius: '6px',
			boxShadow: '0 6px 18px rgba(0,0,0,0.3)',
			pointerEvents: 'none',
			display: 'none'
		});
		document.body.appendChild(tipEl);
	}
	return tipEl;
}

export function tips(node: HTMLElement, selector: string) {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let over: HTMLElement | null = null;

	/** The title becomes ours: left in place, the browser would show its own too. */
	const take = (el: Element) => {
		if (!(el instanceof HTMLElement) || !el.matches(selector)) return;
		const t = el.getAttribute('title');
		if (t == null) return;
		el.dataset.tip = t;
		el.removeAttribute('title');
		// The title may have been the element's only name.
		if (t && !el.getAttribute('aria-label') && !el.textContent?.trim()) el.setAttribute('aria-label', t);
		if (el === over && tipEl?.style.display === 'block') show(el);
	};
	const sweep = (root: Element) => {
		take(root);
		for (const el of root.querySelectorAll('[title]')) take(el);
	};
	sweep(node);
	const watch = new MutationObserver((records) => {
		for (const r of records) {
			if (r.type === 'attributes') take(r.target as Element);
			else for (const n of r.addedNodes) if (n instanceof Element) sweep(n);
		}
	});
	watch.observe(node, { subtree: true, childList: true, attributes: true, attributeFilter: ['title'] });

	function show(el: HTMLElement) {
		const text = el.dataset.tip;
		// A button whose menu is open beside it needs no tooltip over the menu.
		if (!text || el.getAttribute('aria-expanded') === 'true') return hide();
		const tip = box();
		tip.textContent = text;
		tip.style.display = 'block';
		const r = el.getBoundingClientRect();
		const t = tip.getBoundingClientRect();
		// Beside the element, on the side with room; kept inside the window.
		const right = r.right + 8 + t.width <= window.innerWidth - 4;
		const left = right ? r.right + 8 : Math.max(4, r.left - 8 - t.width);
		const top = Math.max(4, Math.min(r.top + r.height / 2 - t.height / 2, window.innerHeight - t.height - 4));
		tip.style.left = `${left}px`;
		tip.style.top = `${top}px`;
	}
	function hide() {
		clearTimeout(timer);
		if (tipEl && tipEl.style.display !== 'none') {
			tipEl.style.display = 'none';
			lastHidden = performance.now();
		}
	}
	const target = (e: Event) => {
		const el = (e.target as Element | null)?.closest?.(selector);
		return el instanceof HTMLElement && node.contains(el) ? el : null;
	};
	const onOver = (e: Event) => {
		const el = target(e);
		if (el === over) return;
		over = el;
		hide();
		if (!el) return;
		const warm = performance.now() - lastHidden < WARM_MS;
		timer = setTimeout(() => show(el), warm ? 0 : SHOW_AFTER_MS);
	};
	const onLeave = () => {
		over = null;
		hide();
	};
	// A click acts on the button: the tooltip has done its work.
	const onDown = () => hide();
	const onFocus = (e: Event) => {
		const el = target(e);
		if (el?.matches(':focus-visible')) show(el);
	};

	node.addEventListener('pointerover', onOver);
	node.addEventListener('pointerleave', onLeave);
	node.addEventListener('pointerdown', onDown);
	node.addEventListener('focusin', onFocus);
	node.addEventListener('focusout', onLeave);
	return {
		destroy() {
			watch.disconnect();
			hide();
			node.removeEventListener('pointerover', onOver);
			node.removeEventListener('pointerleave', onLeave);
			node.removeEventListener('pointerdown', onDown);
			node.removeEventListener('focusin', onFocus);
			node.removeEventListener('focusout', onLeave);
		}
	};
}
