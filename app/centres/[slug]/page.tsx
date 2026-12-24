import "../centre-practice.css";
import type { Metadata } from "next";
import CentreRouteCatalog from "../CentreRouteCatalog";
import { centreArea } from "../../../lib/centre-area";
import CentreOverviewMap from "../CentreOverviewMap";
import Link from "next/link";
import { notFound } from "next/navigation";
import { centres, getCentre } from "../../../lib/data";
import { apiCentreToCentre, getCentreBySlug } from "../../../lib/api";
import PlanAccessLink from "../../PlanAccess";
import AccountNavLink from "../../../app/AccountNavLink";
import PageViewTracker from "../../../app/PageViewTracker";
import LanguageSwitcher from "../../../app/LanguageSwitcher";
import MobileMenu from "../../../app/MobileMenu";
import LocalizedNavLinks from "../../../app/LocalizedNavLinks";
import { belgianRegionLabel } from "../../../lib/belgianRegions";
import { localizeCentre } from "../../../lib/localizeContent";
import SiteFooter from "../../../app/SiteFooter";
import { getServerLocale } from "../../../lib/serverLocale";
import { siteCopy } from "../../../lib/siteCopy";

export const dynamic = "force-dynamic";

export function generateStaticParams() {
  return centres.map((centre) => ({ slug: centre.slug }));
}

export async function generateMetadata({ params }: { params: { slug: string } }): Promise<Metadata> {
  const fallback = getCentre(params.slug);
  const apiCentre = await getCentreBySlug(params.slug);
  const name = fallback?.name ?? apiCentre?.name ?? "Driving test centre";
  const description = fallback?.description ?? apiCentre?.description ?? `Explore practice routes and key driving points around ${name}.`;
  return { title: `${name} Driving Test Routes | Drive Coach`, description, alternates: { canonical: `/centres/${params.slug}` }, openGraph: { title: `${name} Driving Test Routes`, description, url: `/centres/${params.slug}` } };
}

export default async function CentrePage({ params }: { params: { slug: string } }) {
  const staticCentre = getCentre(params.slug);
  const apiCentre = await getCentreBySlug(params.slug);
  const rawCentre = apiCentre ? apiCentreToCentre(apiCentre, staticCentre ?? centres[0]) : staticCentre ?? null;
  if (!rawCentre) notFound();
  const locale = getServerLocale();
  const centre = localizeCentre(rawCentre, locale);

  const copy = siteCopy[locale].route;

  return (
    <main className="centre-practice">
      <PageViewTracker eventType="CENTRE_VIEW" centreSlug={params.slug} />
      <nav className="nav shell inner-nav"><Link className="brand" href="/"><span className="brand-mark"><span /></span><span>Drive <span className="brand-accent">Coach</span></span></Link><LocalizedNavLinks items={[{ href: "/#how-it-works", label: "howItWorks" }, { href: "/centres", label: "testCentres" }, { href: "/#pricing", label: "pricing" }]} /><div className="nav-actions"><LanguageSwitcher /><AccountNavLink /><PlanAccessLink /></div><MobileMenu links={[{ href: "/#how-it-works", label: "How it works" }, { href: "/centres", label: "Test centres" }, { href: "/#pricing", label: "Pricing" }, { href: "/account", label: "My account" }]} /></nav>
      <div className="shell centre-workspace">
        <header className="centre-heading">
          <Link href="/centres">← {copy.allCentres}</Link>
          <span> · {belgianRegionLabel(centre.region, locale)}</span>
          <h1>{locale === "nl" ? `Examencentrum ${centre.name}` : `${centre.name} Driving Test Centre`}</h1>
        </header>
        <CentreOverviewMap key={centre.slug} name={centre.name} city={centre.city} coordinates={centreArea(params.slug, apiCentre)} />
        <CentreRouteCatalog key={centre.slug} initialCentre={apiCentre ?? {
          slug: centre.slug, name: centre.name, city: centre.city, area: centre.area, region: centre.region,
          description: centre.description, latitude: null, longitude: null, isPublished: true, routes: []
        }} />
      </div>
      <SiteFooter />
    </main>
  );
}
