import type { Language } from '../../../shared/types.ts';

export function localName(x: { nameEn: string; nameAr: string }, language: Language): string {
  return (language === 'ar' ? x.nameAr || x.nameEn : x.nameEn || x.nameAr) || '';
}

export function variantLabel(x: { size: string; color: string }): string {
  return [x.size, x.color].filter(Boolean).join(' · ');
}
