import type { BuyerCatalogItem } from "../catalog";

export type ChannelNavigationAction = "home" | "back";

export type ChannelHomeView = {
  kind: "home";
  storeName: string;
  greeting: string;
  coverMediaId: string | null;
  categories: { id: string; name: string }[];
};

export type ChannelResultsView = {
  kind: "results";
  title: string;
  items: BuyerCatalogItem[];
  hasPrevious: boolean;
  hasNext: boolean;
};

export type ChannelProductView = {
  kind: "product";
  product: BuyerCatalogItem;
};

export type ChannelView = ChannelHomeView | ChannelResultsView | ChannelProductView;

export type ChannelViewNavigation = {
  home: ChannelNavigationAction;
  back: ChannelNavigationAction | null;
};
