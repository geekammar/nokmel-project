// Public shape for the merchant editor only; no file bytes in page props.
export const DELIVERY_FILE_MAX_BYTES = 2 * 1024 * 1024;
export const DELIVERY_STORE_MAX_BYTES = 10 * 1024 * 1024;
export const DELIVERY_MESSAGE_MAX_LENGTH = 1000;
export const DELIVERY_URL_MAX_LENGTH = 2048;

export type ProductDeliverySettings = {
  enabled: boolean;
  revision: number;
  message: string;
  url: string | null;
  fileName: string | null;
};
