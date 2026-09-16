/**
 * Place the confirm dialog so it cannot cover the primary Submit control.
 * Keep in sync with scripts/test_phase7_demo_surface.mjs.
 */

export type LayoutRect = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
};

export function rectsOverlap(a: LayoutRect, b: LayoutRect, pad = 8): boolean {
  return !(
    a.right + pad < b.left ||
    a.left - pad > b.right ||
    a.bottom + pad < b.top ||
    a.top - pad > b.bottom
  );
}

export function overlayPositionAvoidingSubmit(
  submit: LayoutRect | null,
  viewport: { width: number; height: number },
  panel: { width: number; height: number },
): { top: number; left: number } {
  const inset = 16;
  const width = Math.min(panel.width, Math.max(120, viewport.width - inset * 2));
  const height = Math.min(panel.height, Math.max(80, viewport.height - inset * 2));
  const candidates: Array<{ top: number; left: number }> = [
    { top: inset, left: inset },
    { top: inset, left: Math.max(inset, viewport.width - width - inset) },
    {
      top: Math.max(inset, viewport.height - height - inset),
      left: inset,
    },
    {
      top: Math.max(inset, viewport.height - height - inset),
      left: Math.max(inset, viewport.width - width - inset),
    },
  ];
  if (!submit) {
    return candidates[0];
  }
  for (const pos of candidates) {
    const panelRect: LayoutRect = {
      left: pos.left,
      top: pos.top,
      right: pos.left + width,
      bottom: pos.top + height,
      width,
      height,
    };
    if (!rectsOverlap(panelRect, submit, 12)) {
      return pos;
    }
  }
  const below = submit.bottom + 16;
  if (below + height <= viewport.height - inset) {
    return { top: below, left: inset };
  }
  const above = submit.top - height - 16;
  if (above >= inset) {
    return { top: above, left: inset };
  }
  return candidates[0];
}
