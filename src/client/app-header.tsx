"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import styles from "./app-header.module.css";
import { HandiIcon } from "./ui/icons";

const LINKS = [
  { href: "/chat", label: "Genie" },
  { href: "/orders", label: "Orders" },
  { href: "/profile", label: "Profile" },
];

export function AppHeader() {
  const pathname = usePathname();

  // "page" is this very page, "true" is a page inside it, such as /orders/123.
  function currentValue(href: string) {
    if (pathname === href) return "page";
    return pathname.startsWith(`${href}/`) ? "true" : undefined;
  }

  return (
    <header className={styles.header}>
      <Wordmark />
      <nav aria-label="Main" className={styles.nav}>
        {LINKS.map(({ href, label }) => (
          <Link key={href} href={href} aria-current={currentValue(href)} className={styles.link}>
            {label}
          </Link>
        ))}
      </nav>
    </header>
  );
}

// The name with the pot, a link to the start page. Also for the log in and sign up pages. No prefetch,
// because the start page has much more code than the app and few people go back to it.
export function Wordmark() {
  return (
    <Link href="/" prefetch={false} className={styles.wordmark}>
      <HandiIcon size={28} className={styles.pot} />
      Twiggy
    </Link>
  );
}
