import { clothingIcon } from '../icons/clothing.ts';

export function ClothingGlyph({ iconKey, size = 28, strokeWidth = 1.6 }: { iconKey: string; size?: number; strokeWidth?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={clothingIcon(iconKey).d} />
    </svg>
  );
}

/** A category's icon on its color, as used in tiles and lists. */
export function CategoryBadge({ iconKey, color, size = 40 }: { iconKey: string; color: string; size?: number }) {
  return (
    <span className="cat-badge" style={{ width: size, height: size, background: color }}>
      <ClothingGlyph iconKey={iconKey} size={Math.round(size * 0.66)} />
    </span>
  );
}
