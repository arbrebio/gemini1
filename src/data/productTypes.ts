export interface ProductCardItem {
  name: string;
  image: string;
  desc: string;
  specs?: string[];
  tag?: string;
  warning?: string;
}

export interface ProductGroup {
  id: string;
  title: string;
  intro: string;
  items: ProductCardItem[];
}
