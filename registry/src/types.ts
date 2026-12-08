export type EntryType = 'domain' | 'x_handle' | 'contract' | 'tape';
export type Category = 'official' | 'community' | 'scam';

export interface RegistryEntry {
  id: string;
  type: EntryType;
  value: string;
  name: string;
  category: Category;
  source_url: string;
  added: string;
  notes?: string;
  verified: boolean;
  role?: string;
}

export interface RegistryBundle {
  version: 1;
  entries: RegistryEntry[];
}
