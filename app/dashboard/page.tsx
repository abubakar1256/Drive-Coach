import Link from "next/link";
import DashboardPanel from "./DashboardPanel";
import LanguageSwitcher from "../LanguageSwitcher";
import AccountNavLink from "../AccountNavLink";
import LocalizedNavLinks, { LocalizedNavText } from "../LocalizedNavLinks";
import SiteFooter from "../SiteFooter";
import MobileMenu from "../MobileMenu";

export default function DashboardPage() {
  return (
    <main className="dashboard-page">
      <nav className="nav shell inner-nav">
        <Link className="brand" href="/"><span className="brand-mark"><span /></span><span>Drive <span className="brand-accent">Coach</span></span></Link>
        <LocalizedNavLinks items={[{ href: "/centres", label: "testCentres" }, { href: "/#pricing", label: "pricing" }, { href: "/account", label: "account" }]} />
        <div className="nav-actions"><LanguageSwitcher /><AccountNavLink /><Link className="button button-small" href="/centres"><LocalizedNavText item="findRoute" /> <span>↗</span></Link></div>
        <MobileMenu links={[{ href: "/centres", label: "Test centres" }, { href: "/#pricing", label: "Pricing" }, { href: "/account", label: "My account" }]} />
      </nav>
      <section className="shell dashboard-shell">
        <DashboardPanel />
      </section>
      <SiteFooter />
    </main>
  );
}
