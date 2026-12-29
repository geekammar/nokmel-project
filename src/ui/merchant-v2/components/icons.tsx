import type { SVGProps } from "react";

export type MerchantIconName =
  | "home"
  | "orders"
  | "conversations"
  | "products"
  | "myStore"
  | "user"
  | "chevronStart"
  | "chevronEnd"
  | "back"
  | "checkCircle"
  | "circle"
  | "clock"
  | "warning"
  | "pauseCircle"
  | "lock"
  | "error"
  | "info"
  | "inbox"
  | "share"
  | "copy"
  | "eye"
  | "eyeOff"
  | "add"
  | "wallet"
  | "contrast"
  | "language"
  | "install"
  | "switchStore"
  | "signOut"
  | "rocket"
  | "help"
  | "refresh"
  | "close"
  | "admin"
  | "externalLink"
  | "search"
  | "archive"
  | "edit"
  | "image"
  | "arrowUp"
  | "arrowDown"
  | "unlink"
  | "folder"
  | "upload";

export function MerchantIcon({
  name,
  size = 20,
  className,
  ...rest
}: {
  name: MerchantIconName;
  size?: number;
} & Omit<SVGProps<SVGSVGElement>, "width" | "height" | "viewBox" | "children">) {
  const shared: SVGProps<SVGSVGElement> = {
    viewBox: "0 0 24 24",
    width: size,
    height: size,
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": true,
    className,
    ...rest,
  };

  switch (name) {
    case "home":
      return (
        <svg {...shared}>
          <path d="M4 10.5 12 4l8 6.5" />
          <path d="M6 9.5V20h12V9.5" />
          <path d="M10 20v-5h4v5" />
        </svg>
      );
    case "orders":
      return (
        <svg {...shared}>
          <path d="M6 3h12v18l-2.5-1.6L13 21l-2.5-1.6L8 21l-2-1.6V3z" />
          <path d="M9 8h6M9 12h6M9 16h4" />
        </svg>
      );
    case "conversations":
      return (
        <svg {...shared}>
          <path d="M4 5.5h16v10H9l-4 3v-13z" />
          <path d="M8 9h8M8 12h5" />
        </svg>
      );
    case "products":
      return (
        <svg {...shared}>
          <path d="M12 3 21 7.5v9L12 21 3 16.5v-9z" />
          <path d="M3 7.5 12 12l9-4.5" />
          <path d="M12 12v9" />
        </svg>
      );
    case "myStore":
      return (
        <svg {...shared}>
          <path d="M4 10h16l-2-5H6l-2 5z" />
          <path d="M5 10v9h14v-9" />
          <path d="M10 19v-5h4v5" />
        </svg>
      );
    case "user":
      return (
        <svg {...shared}>
          <circle cx="12" cy="8.5" r="3.5" />
          <path d="M5 20c.8-3.8 3.6-5.5 7-5.5s6.2 1.7 7 5.5" />
        </svg>
      );
    case "chevronEnd":
      return (
        <svg {...shared}>
          <path d="m9 6 6 6-6 6" />
        </svg>
      );
    case "chevronStart":
      return (
        <svg {...shared}>
          <path d="m15 6-6 6 6 6" />
        </svg>
      );
    case "back":
      return (
        <svg {...shared}>
          <path d="M19 12H5" />
          <path d="m11 6-6 6 6 6" />
        </svg>
      );
    case "checkCircle":
      return (
        <svg {...shared}>
          <circle cx="12" cy="12" r="9" />
          <path d="m8 12.5 2.6 2.6L16 9.5" />
        </svg>
      );
    case "circle":
      return (
        <svg {...shared}>
          <circle cx="12" cy="12" r="9" />
        </svg>
      );
    case "clock":
      return (
        <svg {...shared}>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3 2" />
        </svg>
      );
    case "warning":
      return (
        <svg {...shared}>
          <path d="M12 4 3.5 19h17z" />
          <path d="M12 10v3.5" />
          <path d="M12 16.8h.01" />
        </svg>
      );
    case "pauseCircle":
      return (
        <svg {...shared}>
          <circle cx="12" cy="12" r="9" />
          <path d="M10 9v6M14 9v6" />
        </svg>
      );
    case "lock":
      return (
        <svg {...shared}>
          <rect x="5" y="11" width="14" height="9" rx="2" />
          <path d="M8 11V8a4 4 0 0 1 8 0v3" />
        </svg>
      );
    case "error":
      return (
        <svg {...shared}>
          <circle cx="12" cy="12" r="9" />
          <path d="m9.5 9.5 5 5M14.5 9.5l-5 5" />
        </svg>
      );
    case "info":
      return (
        <svg {...shared}>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 11v5" />
          <path d="M12 8h.01" />
        </svg>
      );
    case "inbox":
      return (
        <svg {...shared}>
          <path d="M4 13V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v7l-2.5 6h-11z" />
          <path d="M4 13h4.5l1.5 2h4l1.5-2H20" />
        </svg>
      );
    case "share":
      return (
        <svg {...shared}>
          <circle cx="18" cy="5.5" r="2.5" />
          <circle cx="6" cy="12" r="2.5" />
          <circle cx="18" cy="18.5" r="2.5" />
          <path d="m8.2 10.8 7.6-4.1M8.2 13.2l7.6 4.1" />
        </svg>
      );
    case "copy":
      return (
        <svg {...shared}>
          <rect x="9" y="9" width="11" height="11" rx="2" />
          <path d="M5 15V6a2 2 0 0 1 2-2h9" />
        </svg>
      );
    case "eye":
      return (
        <svg {...shared}>
          <path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" />
          <circle cx="12" cy="12" r="2.75" />
        </svg>
      );
    case "eyeOff":
      return (
        <svg {...shared}>
          <path d="M3 3l18 18" />
          <path d="M10.6 10.6a2.75 2.75 0 0 0 3.8 3.8" />
          <path d="M9.4 5.7A9.7 9.7 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16.8 16.8 0 0 1-3.2 4.1" />
          <path d="M6.1 6.1A16.5 16.5 0 0 0 2.5 12s3.5 6.5 9.5 6.5a9.7 9.7 0 0 0 3.9-.8" />
        </svg>
      );
    case "add":
      return (
        <svg {...shared}>
          <path d="M12 5v14M5 12h14" />
        </svg>
      );
    case "wallet":
      return (
        <svg {...shared}>
          <rect x="3.5" y="6" width="17" height="13" rx="2" />
          <path d="M3.5 10h17" />
          <circle cx="16.5" cy="14.5" r="1" />
        </svg>
      );
    case "contrast":
      return (
        <svg {...shared}>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor" stroke="none" />
        </svg>
      );
    case "language":
      return (
        <svg {...shared}>
          <circle cx="12" cy="12" r="9" />
          <path d="M3 12h18" />
          <path d="M12 3c2.5 2.5 4 5.7 4 9s-1.5 6.5-4 9c-2.5-2.5-4-5.7-4-9s1.5-6.5 4-9z" />
        </svg>
      );
    case "install":
      return (
        <svg {...shared}>
          <rect x="6" y="2.5" width="12" height="19" rx="2" />
          <path d="M12 8v6M9.5 11.5 12 14l2.5-2.5" />
          <path d="M11 18h2" />
        </svg>
      );
    case "switchStore":
      return (
        <svg {...shared}>
          <path d="M7 7h12l-3-3M17 17H5l3 3" />
        </svg>
      );
    case "signOut":
      return (
        <svg {...shared}>
          <path d="M9 21H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3" />
          <path d="M16 17l5-5-5-5" />
          <path d="M21 12H9" />
        </svg>
      );
    case "rocket":
      return (
        <svg {...shared}>
          <path d="M12 3c3.5 1.5 6 5.5 6 10l-3 3-3-1.5L9 16l-3-3c0-4.5 2.5-8.5 6-10z" />
          <circle cx="12" cy="10" r="1.5" />
          <path d="M9 19l-1 2M15 19l1 2" />
        </svg>
      );
    case "help":
      return (
        <svg {...shared}>
          <circle cx="12" cy="12" r="9" />
          <path d="M9.5 9.5a2.5 2.5 0 0 1 4.8.8c0 1.7-2.3 2-2.3 3.7" />
          <path d="M12 17h.01" />
        </svg>
      );
    case "refresh":
      return (
        <svg {...shared}>
          <path d="M20 11a8 8 0 1 0 2 5.3" />
          <path d="M20 4v7h-7" />
        </svg>
      );
    case "close":
      return (
        <svg {...shared}>
          <path d="m6 6 12 12M18 6 6 18" />
        </svg>
      );
    case "admin":
      return (
        <svg {...shared}>
          <path d="M12 3 4 6.5V12c0 5 3.4 8.2 8 9 4.6-.8 8-4 8-9V6.5z" />
          <path d="m9.5 12 1.8 1.8 3.5-3.6" />
        </svg>
      );
    case "externalLink":
      return (
        <svg {...shared}>
          <path d="M14 4h6v6" />
          <path d="M20 4 11 13" />
          <path d="M19 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5" />
        </svg>
      );
    case "search":
      return (
        <svg {...shared}>
          <circle cx="11" cy="11" r="6.5" />
          <path d="m16 16 4.5 4.5" />
        </svg>
      );
    case "archive":
      return (
        <svg {...shared}>
          <rect x="3" y="4" width="18" height="4.5" rx="1.2" />
          <path d="M5 8.5V19a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19V8.5" />
          <path d="M10 13h4" />
        </svg>
      );
    case "edit":
      return (
        <svg {...shared}>
          <path d="m14.5 5.5 4 4" />
          <path d="M4 20l4.5-1 12-12a2.83 2.83 0 0 0-4-4l-12 12L4 20z" />
        </svg>
      );
    case "image":
      return (
        <svg {...shared}>
          <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
          <circle cx="9" cy="9.5" r="1.4" />
          <path d="m5.5 17 4.4-4.3 3.3 3.2 2-2 3.3 3.1" />
        </svg>
      );
    case "arrowUp":
      return (
        <svg {...shared}>
          <path d="M12 19V5" />
          <path d="m6 11 6-6 6 6" />
        </svg>
      );
    case "arrowDown":
      return (
        <svg {...shared}>
          <path d="M12 5v14" />
          <path d="m6 13 6 6 6-6" />
        </svg>
      );
    case "unlink":
      return (
        <svg {...shared}>
          <path d="M10 13a4 4 0 0 1 0-5.6l1.8-1.8a4 4 0 0 1 5.6 5.6l-1.1 1.1" />
          <path d="M14 11a4 4 0 0 1 0 5.6l-1.8 1.8a4 4 0 0 1-5.6-5.6l1.1-1.1" />
          <path d="m4 4 16 16" />
        </svg>
      );
    case "folder":
      return (
        <svg {...shared}>
          <path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
        </svg>
      );
    case "upload":
      return (
        <svg {...shared}>
          <path d="M12 16V4" />
          <path d="m7 9 5-5 5 5" />
          <path d="M4 16v2.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V16" />
        </svg>
      );
  }
}
