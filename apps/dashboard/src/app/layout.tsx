import type { Metadata } from "next";
import Nav from "@/components/Nav";
import "./globals.css";

export const metadata: Metadata = {
  title: "MCP Firewall",
  description: "Controllo e audit delle chiamate MCP",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="it">
      <body>
        <Nav>{children}</Nav>
      </body>
    </html>
  );
}
