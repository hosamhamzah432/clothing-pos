// The two shops this program runs. Each has its own data; this is only their names and look.
export type StoreId = 'hosam' | 'assaf';

export interface StoreInfo {
  id: StoreId;
  nameEn: string;
  nameAr: string;
  /** Folder (inside the app's data) holding this shop's database and logo. */
  folder: string;
  /** Folder in Documents for this shop's backups. */
  backups: string;
  /** Phone access port the first time it's turned on. */
  phonePort: number;
}

export const STORES: Record<StoreId, StoreInfo> = {
  hosam: { id: 'hosam', nameEn: 'Hosam Fashion', nameAr: 'حسام للأزياء', folder: 'data', backups: 'Clothing POS Backups', phonePort: 8443 },
  assaf: { id: 'assaf', nameEn: 'Assaf Sport', nameAr: 'عساف سبورت', folder: 'data-assaf', backups: 'Clothing POS Backups - Assaf Sport', phonePort: 8444 },
};

export const isStoreId = (v: unknown): v is StoreId => v === 'hosam' || v === 'assaf';
