import "./globals.css";
import Link from "next/link";
export const metadata = {
  title: "Prowider | Lead Distribution System",
  description:
    "Customer enquiries, automated provider allocation and subscription testing.",
};
export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <header className="header">
          <div className="header-inner">
            <Link className="brand" href="/request-service">
              <span className="brand-mark" aria-hidden="true">
                P
              </span>
              <span>
                pro<span className="brand-accent">wider</span>
                <small>OPERATIONS</small>
              </span>
            </Link>
            <nav aria-label="Main navigation">
              <Link href="/request-service">Request service</Link>
              <Link href="/dashboard">Provider dashboard</Link>
              <Link href="/test-tools">Test tools</Link>
            </nav>
          </div>
        </header>
        <main className="container">{children}</main>
        <footer className="footer">
          <span>© Prowider</span>
          <span>Lead distribution system</span>
        </footer>
      </body>
    </html>
  );
}
