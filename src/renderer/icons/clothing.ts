// Original clothing icon set for categories. 24×24 grid, drawn as outlines (stroke), colorable.
// Each icon has English and Arabic names so the picker can be searched in either language.

export interface ClothingIcon {
  key: string;
  en: string;
  ar: string;
  d: string;
}

const TEE = 'M9 3.5 4.5 5.5 2.8 10l3 1.3 1-2.3v11.5h10.4V9l1 2.3 3-1.3-1.7-4.5L15 3.5c-.5 1.3-1.6 2-3 2s-2.5-.7-3-2Z';
const LONG = 'M9.2 3.5 5.2 5 3 11.5v7.5h2.6v-7L7 10v10.5h10V10l1.4 2v7H21v-7.5L18.8 5l-4-1.5c-.6 1.2-1.6 1.8-2.8 1.8s-2.2-.6-2.8-1.8Z';
const BLAZER = 'M9 3.5 5.2 5 3 11.5v7.5h2.6v-7L7 10v10.5h10V10l1.4 2v7H21v-7.5L18.8 5 15 3.5 12 10 9 3.5Z M9 3.5l-.6 3L10 8 M15 3.5l.6 3L14 8 M12 10v10.5';
const TANK = 'M8.3 3c0 3 1.4 5 3.7 5s3.7-2 3.7-5 M8.3 3h-.9c.2 3-.4 5.5-1.4 7.5v10h12v-10c-1-2-1.6-4.5-1.4-7.5h-.9';
const TROUSERS = 'M6.5 3h11l1 18h-4.7L12 9l-1.8 12H5.5l1-18Z M6.3 6h11.4';

export const CLOTHING_ICONS: ClothingIcon[] = [
  // Tops
  { key: 'tshirt', en: 'T-shirt', ar: 'تيشيرت', d: TEE },
  { key: 'polo', en: 'Polo', ar: 'بولو', d: `${TEE} M9.6 4.4 12 7.3l2.4-2.9 M12 7.3v3` },
  { key: 'shirt', en: 'Shirt', ar: 'قميص', d: `${LONG} M9.2 3.5 10.3 7 12 5.3 13.7 7l1.1-3.5 M12 5.3v15.2 M12 9h.01 M12 12h.01 M12 15h.01` },
  { key: 'blouse', en: 'Blouse', ar: 'بلوزة', d: 'M9 4 5 5.5 3.5 9.5l2.7 1 1-2-.7 11.5h11l-.7-11.5 1 2 2.7-1L18.5 5.5 15 4c-.6 1.6-1.7 2.4-3 2.4S9.6 5.6 9 4Z M10.3 8.2 12 9.3l1.7-1.1 M7 14.5c1.6.8 3.3 1.2 5 1.2s3.4-.4 5-1.2' },
  { key: 'tank_top', en: 'Tank top', ar: 'بلوزة بدون أكمام', d: TANK },
  { key: 'undershirt', en: 'Undershirt', ar: 'فانيلة داخلية', d: `${TANK} M9 13v5.5 M12 13v5.5 M15 13v5.5` },
  { key: 'sweater', en: 'Sweater', ar: 'كنزة صوف', d: `${LONG} M7 18.5h10 M3 17h2.6 M18.4 17H21` },
  { key: 'hoodie', en: 'Hoodie', ar: 'هودي', d: `${LONG} M9.2 3.5C9 2.2 10.3 1.5 12 1.5s3 .7 2.8 2 M11 5.5v3 M13 5.5v3 M9 14.5h6l.8 3.5H8.2L9 14.5Z` },
  { key: 'sweatshirt', en: 'Sweatshirt', ar: 'سويت شيرت', d: `${LONG} M11 4.8l1 1.4 1-1.4 M7 18.5h10` },
  { key: 'cardigan', en: 'Cardigan', ar: 'جاكيت صوف', d: `${LONG} M9.2 3.5 12 10 14.8 3.5 M12 10v10.5 M10.6 12.5h.01 M10.6 15.5h.01 M10.6 18.5h.01` },
  { key: 'jacket', en: 'Jacket', ar: 'جاكيت', d: `${LONG} M12 5.3v15.2 M9.2 3.5 8.5 6 12 8l3.5-2-.7-2.5 M8.3 14h2 M13.7 14h2` },
  { key: 'puffer', en: 'Puffer jacket', ar: 'جاكيت منفوخ', d: `${LONG} M12 5.3v15.2 M7 9h10 M7 12.8h10 M7 16.6h10` },
  { key: 'coat', en: 'Coat', ar: 'معطف', d: 'M9 2.5 5.5 4 3.5 11v9h2.4v-8L7 10l-.5 12h11L17 10l1.1 2v8h2.4v-9l-2-7L15 2.5 12 8 9 2.5Z M12 8v14 M10.3 12h.01 M10.3 15.5h.01 M13.7 12h.01 M13.7 15.5h.01' },
  { key: 'blazer', en: 'Blazer', ar: 'بليزر', d: `${BLAZER} M15.3 12.5h1.5` },
  { key: 'suit', en: 'Suit', ar: 'بدلة', d: `${BLAZER} M11.4 5.8h1.2l-.2 1.2.6 2.6-1 1-1-1 .6-2.6-.2-1.2Z` },
  { key: 'vest', en: 'Waistcoat', ar: 'صديري', d: 'M8.5 3 6 5.5V19l3 1.5 3-1.5 3 1.5 3-1.5V5.5L15.5 3 12 10 8.5 3Z M12 10v9.5 M10.8 12.5h.01 M10.8 15.5h.01' },
  { key: 'tracksuit', en: 'Tracksuit', ar: 'بدلة رياضية', d: `${LONG} M12 5.3v15.2 M4.2 8.5 2.9 18 M19.8 8.5l1.3 9.5` },
  // Bottoms
  { key: 'jeans', en: 'Jeans', ar: 'جينز', d: `${TROUSERS} M8.6 6c0 1.6.8 2.6 2 2.6 M15.4 6c0 1.6-.8 2.6-2 2.6` },
  { key: 'trousers', en: 'Trousers', ar: 'بنطلون', d: `${TROUSERS} M8.3 9.5 7.8 20 M15.7 9.5l.5 10.5 M12 4.5h.01` },
  { key: 'shorts', en: 'Shorts', ar: 'شورت', d: 'M6 4h12l1 11h-5.5L12 9.5 10.5 15H5L6 4Z M5.8 6.5h12.4' },
  { key: 'joggers', en: 'Joggers', ar: 'بنطلون رياضي', d: 'M6.5 3h11l.5 15.5-.5 2.5H14l-1.5-11.5L11 21H7.5L7 18.5 6.5 3Z M7 18.5h3.8 M13.3 18.5H18 M11 5.2l-.4 2 M13 5.2l.4 2' },
  { key: 'leggings', en: 'Leggings', ar: 'ليقنز', d: 'M7.5 3h9l-.3 18h-3L12 8.5 10.8 21h-3L7.5 3Z M7.6 5.2h8.8' },
  { key: 'skirt', en: 'Skirt', ar: 'تنورة', d: 'M8 3h8l3.5 17h-15L8 3Z M7.6 5.3h8.8 M10 5.5 9 20 M14 5.5 15 20 M12 5.5V20' },
  // Dresses & traditional
  { key: 'dress', en: 'Dress', ar: 'فستان', d: 'M9 2.5v3l-1.5 3L10 10 5 21h14l-5-11 2.5-1.5-1.5-3v-3 M9 5.5c1 .8 2 1.2 3 1.2s2-.4 3-1.2 M9.5 10h5' },
  { key: 'abaya', en: 'Abaya', ar: 'عباية', d: 'M9.5 2.5 12 4l2.5-1.5 4 2L21.5 11l-2.4 1-1.6-3 .5 12.5H6L6.5 9 4.9 12l-2.4-1 3-6.5 4-2Z M12 4v17.5' },
  { key: 'thobe', en: 'Thobe', ar: 'ثوب', d: 'M9.3 3 5.5 4.5 3.5 12.5h2.4L7.3 8 7 21.5h10l-.3-13.5 1.4 4.5h2.4l-2-8L14.7 3c-.7.8-1.6 1.2-2.7 1.2S10 3.8 9.3 3Z M12 4.2v5.6 M12 6.2h.01 M12 8.2h.01' },
  { key: 'jalabiya', en: 'Jalabiya', ar: 'جلابية', d: 'M9.5 3 12 5l2.5-2 4.5 2 2.5 6-2.3 1-2.2-3.5L17.5 21.5h-11L7.5 8.5 5.3 12 3 11l2.5-6 4-2Z M10.5 5.5 12 9l1.5-3.5 M8.5 17.5c2.3.6 4.7.6 7 0' },
  { key: 'hijab', en: 'Hijab', ar: 'حجاب', d: 'M12 2.5c-4 0-6.5 3.2-6.5 7.2 0 2.2.7 4 2 5.3L5 21.5h14l-2.5-6.5c1.3-1.3 2-3.1 2-5.3 0-4-2.5-7.2-6.5-7.2Z M12 6c-2 0-3.3 1.6-3.3 3.8S10 14 12 14s3.3-2 3.3-4.2S14 6 12 6Z' },
  { key: 'scarf', en: 'Scarf', ar: 'شال', d: 'M6 5c3 2 9 2 12 0v3c-3 2-9 2-12 0V5Z M14 8.8 15.5 20l2.5-1-1.8-10.4 M15 13l2-.7 M15.5 16.5l2-.7' },
  { key: 'shemagh', en: 'Shemagh', ar: 'شماغ', d: 'M3 6h18l-9 14L3 6Z M7.2 6 12 13.5 16.8 6 M9.6 9.8h4.8 M5.5 6v-.5 M8.5 6v-.5 M11.5 6v-.5 M14.5 6v-.5 M17.5 6v-.5' },
  // Sleep, underwear, swim
  { key: 'pajamas', en: 'Pajamas', ar: 'بيجامة', d: 'M9 3 6 4.3 4 8.5l2 .9L7 8v5h10V8l1 1.4 2-.9-2-4.2L15 3l-3 2.5L9 3Z M12 5.5V13 M7.5 15h9l.5 6.5h-3.2L12 17l-1.8 4.5H7L7.5 15Z' },
  { key: 'boxers', en: 'Men’s underwear', ar: 'ملابس داخلية رجالي', d: 'M4 6h16v3.5l-1.5 9h-4.7L12 13.5l-1.8 5H5.5L4 9.5V6Z M4 8.5h16' },
  { key: 'briefs', en: 'Women’s underwear', ar: 'ملابس داخلية نسائي', d: 'M4 7h16l-1 2.5c-2.5 1.5-4 5-4.5 9.5h-5C9 14.5 7.5 11 5 9.5L4 7Z' },
  { key: 'bra', en: 'Bra', ar: 'صدرية', d: 'M3 10c1.6 0 2.8 1 3.1 2.6.3 1.5 1.5 2.4 2.9 2.4 1.6 0 2.6-1 3-2.4.4 1.4 1.4 2.4 3 2.4 1.4 0 2.6-.9 2.9-2.4.3-1.6 1.5-2.6 3.1-2.6 M6.1 12.6 7 4.5 M17.9 12.6 17 4.5 M3 10v3.5h2.5 M21 10v3.5h-2.5' },
  { key: 'socks', en: 'Socks', ar: 'جوارب', d: 'M9 3h6v9.5l3.6 3.2c1 .9 1 2.4.1 3.4l-.6.6c-.9.9-2.3 1-3.3.2L9 15.5V3Z M9 6h6' },
  { key: 'tights', en: 'Tights', ar: 'جوارب طويلة', d: 'M7.5 3h9l-.6 15.5 1.6 1v2h-3.6l-1.4-13-1.1 10.5 1.6 1v2H8.4L8 18.5 7.5 3Z M7.6 5.2h8.8' },
  { key: 'swimwear', en: 'Swimwear', ar: 'ملابس سباحة', d: 'M8 3c.3 3 1.3 5 4 5s3.7-2 4-5 M8 3 7 3.5c.3 4 .2 7.5-.8 10.5L9 20.5h6l2.8-6.5c-1-3-1.1-6.5-.8-10.5L16 3' },
  // Babies & kids
  { key: 'onesie', en: 'Baby onesie', ar: 'ملابس رضّع', d: 'M8.5 3 5 5l-1.5 3.5L6 10l1.5-2v6.5c0 1.5.8 2.8 2 3.5l.5 3.5h4l.5-3.5c1.2-.7 2-2 2-3.5V8l1.5 2 2.5-1.5L19 5l-3.5-2c-.6 1.2-2 2-3.5 2S9.1 4.2 8.5 3Z M10 21h4' },
  { key: 'kids', en: 'Kids’ clothing', ar: 'ملابس أطفال', d: `${TEE} M12 11.3l.9 1.8 2 .3-1.4 1.4.3 2-1.8-.9-1.8.9.3-2-1.4-1.4 2-.3.9-1.8Z` },
  // Footwear
  { key: 'shoes', en: 'Shoes', ar: 'أحذية', d: 'M2.5 16.5v-3c0-1 .8-1.7 1.8-1.7H9l2.3-3.3h3.2c.8 2.6 3 4 5.5 4.6 1 .2 1.5 1 1.5 2v1.4h-19Z M2.5 19h19 M10.8 11.3l1.2.9 M12.6 9.8l1.2.9' },
  { key: 'sneakers', en: 'Sneakers', ar: 'أحذية رياضية', d: 'M2.5 17v-6c1.5 0 2.5-1 3-3h3c.5 1.5 1.5 2.5 3 2.5l3.5 1.5c2 .8 4 1.5 5.5 3V17h-18Z M2.5 19.5h19v-2.5 M9 11.5l1.2 1 M11 11l1.2 1' },
  { key: 'heels', en: 'Heels', ar: 'كعب عالٍ', d: 'M3.5 16.5c3 0 5.5-2 7.5-5l1.5-2.2c1-1.4 3-1.5 4-.2l3.5 4.4-1 1.5h-1.5l-.8 6.5 M17.3 15l-4.8 2H3.5v-.5' },
  { key: 'sandals', en: 'Sandals', ar: 'صنادل', d: 'M5 18.5c0-1 .8-1.5 2-1.5h10.5c1.6 0 3 .7 3 1.8s-1.4 1.7-3 1.7H7c-1.2 0-2-.8-2-2Z M8 17l2.5-5h4l2 5 M9.2 14.5h6.3' },
  { key: 'slippers', en: 'Slippers', ar: 'شبشب', d: 'M4 17c0-3 2-5.5 6-6.5l3-.5c4 0 7 2.5 7 5.5 0 1.5-1 2.5-2.5 2.5h-11C5 18 4 17.8 4 17Z M10 10.5c1.5 2 2.5 4 2.5 7.5' },
  { key: 'boots', en: 'Boots', ar: 'بوت', d: 'M7 2.5h6v10l5.5 2.5c1.5.7 2.5 1.8 2.5 3.5V20H7V2.5Z M7 17h14 M7 6.5h6' },
  // Accessories
  { key: 'belt', en: 'Belt', ar: 'حزام', d: 'M2.5 9.5h19v5h-19z M8 8h5v8H8z M10.5 12h3.5' },
  { key: 'tie', en: 'Tie', ar: 'ربطة عنق', d: 'M10 3h4l-.6 2.5L15.5 17 12 21l-3.5-4 2.1-11.5L10 3Z M10.6 5.5h2.8' },
  { key: 'cap', en: 'Cap', ar: 'كاب', d: 'M4 14c0-4.4 3.6-8 8-8s8 3.6 8 8H4Z M20 14h1.5c.8 0 1.3.9.7 1.5l-1 1H4V14 M12 6V4.5 M12 6c-1.5 2-2 5-2 8' },
  { key: 'hat', en: 'Hat', ar: 'قبعة', d: 'M3 16c2 1.5 5.5 2 9 2s7-.5 9-2 M6.5 16.5 7.5 9c.3-2 2-3 4.5-3s4.2 1 4.5 3l1 7.5 M7.3 13h9.4' },
  { key: 'beanie', en: 'Beanie', ar: 'طاقية صوف', d: 'M5 15c0-4.5 3-8.5 7-8.5s7 4 7 8.5 M4.5 15h15v4h-15z M12 3a1.6 1.6 0 1 0 0 3.2A1.6 1.6 0 0 0 12 3Z M8 15v4 M12 15v4 M16 15v4' },
  { key: 'gloves', en: 'Gloves', ar: 'قفازات', d: 'M8 21v-4.5L4.5 12c-.8-1-.5-2.3.6-2.8.8-.4 1.8-.1 2.3.6L8 11V4.5a1.2 1.2 0 0 1 2.4 0V10V3.2a1.2 1.2 0 0 1 2.4 0V10V4a1.2 1.2 0 0 1 2.4 0v6.5-4a1.2 1.2 0 0 1 2.4 0V14c0 2.5-1 4-2.3 5v2 M8 18.5h7.4' },
  { key: 'handbag', en: 'Handbag', ar: 'حقيبة يد', d: 'M4.5 9h15l-1 11.5h-13L4.5 9Z M8.5 9V7a3.5 3.5 0 0 1 7 0v2' },
  { key: 'backpack', en: 'Backpack', ar: 'حقيبة ظهر', d: 'M6 9a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v11.5H6V9Z M10 4V2.5h4V4 M8.5 14h7v6.5h-7z M8.5 16.5h7' },
  { key: 'wallet', en: 'Wallet', ar: 'محفظة', d: 'M4 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7Zm0 0 2-3h10v3 M16 12.5h4v3h-4a1.5 1.5 0 0 1 0-3Z' },
  { key: 'sunglasses', en: 'Sunglasses', ar: 'نظارات شمسية', d: 'M2.5 9h19 M3.5 9l.8 5c.2 1.2 1.2 2 2.4 2h1.6c1.2 0 2.2-.8 2.5-2l.7-5 M20.5 9l-.8 5c-.2 1.2-1.2 2-2.4 2h-1.6c-1.2 0-2.2-.8-2.5-2L12.5 9' },
  { key: 'jewelry', en: 'Jewelry', ar: 'إكسسوارات ومجوهرات', d: 'M12 9.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11Z M9.5 6 12 9.5 14.5 6l-1-2h-3l-1 2Z' },
  { key: 'watch', en: 'Watch', ar: 'ساعة', d: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10Z M9 7.8 9.6 3h4.8l.6 4.8 M9 16.2l.6 4.8h4.8l.6-4.8 M12 9.5V12l1.5 1' },
  { key: 'perfume', en: 'Perfume', ar: 'عطور', d: 'M9 8h6v2.5c1.8.8 3 2.5 3 4.5v4.5c0 .8-.7 1.5-1.5 1.5h-9c-.8 0-1.5-.7-1.5-1.5V15c0-2 1.2-3.7 3-4.5V8Z M10 4.5h4V8h-4z M12 4.5V3' },
  { key: 'gift_card', en: 'Gift card', ar: 'بطاقة هدية', d: 'M3 6.5h18v11H3z M3 10.5h18 M12 6.5v11 M12 6.5c-1-2-3.5-2.5-4-1s1.5 2 4 1Zm0 0c1-2 3.5-2.5 4-1s-1.5 2-4 1Z' },
  { key: 'hanger', en: 'General', ar: 'عام', d: 'M12 7.5V6.3c0-.8.7-1.3 1.4-1.6A1.8 1.8 0 1 0 10.2 3.2 M12 7.5 3 14.5c-.7.6-.3 1.5.6 1.5h16.8c.9 0 1.3-.9.6-1.5L12 7.5Z' },
  { key: 'accessories', en: 'Accessories', ar: 'إكسسوارات', d: 'M3.5 12.5 11 5h7.5a1 1 0 0 1 1 1v7.5l-7.5 7.5a1.4 1.4 0 0 1-2 0l-6.5-6.5a1.4 1.4 0 0 1 0-2Z M15.5 8.5h.01' },
];

const BY_KEY = new Map(CLOTHING_ICONS.map((i) => [i.key, i]));

export function clothingIcon(key: string): ClothingIcon {
  return BY_KEY.get(key) ?? BY_KEY.get('hanger')!;
}
