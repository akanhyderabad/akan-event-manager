import Image from 'next/image';
import type { TicketCatalog } from '@/lib/ticket-sales';
import { beveragePackages, beverageAvailabilityNote, beverageExclusionsNote, guideForProduct, sharedBeverages, standingAreaNote, venueSections, type BeveragePackageId } from '@/lib/nye-guest-guide';

const layoutPath = '/assets/new-year-2026-layout-v2.png';
export const guestGuidePath = '/assets/akan-nye-guest-guide.pdf';
const money = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export function PackageInfo({ productId }: { productId: string }) {
  const guide = guideForProduct(productId);
  if (!guide) return null;
  return <span className="nye-package-info">
    {guide.standingOnly && <span className="nye-standing-badge">Standing only · No seating</span>}
    <span className={`nye-package-badge ${guide.packageId}`}>{guide.packageName} beverages</span>
    {guide.range && <span className="nye-package-range">Layout: {guide.range}</span>}
  </span>;
}

export function BeverageGuide({ packageIds }: { packageIds?: readonly BeveragePackageId[] }) {
  const packages = packageIds ? beveragePackages.filter(item => packageIds.includes(item.id)) : beveragePackages;
  return <div className="nye-beverage-guide">
    <div className="nye-beverage-grid">
      {packages.map(item => <article className={`nye-beverage-card ${item.id}`} key={item.id}>
        <header><h3>{item.name}</h3><p>{item.sections}</p></header>
        <dl>{item.selections.map(selection => <div key={selection.category}><dt>{selection.category}</dt><dd>{selection.brands}</dd></div>)}</dl>
      </article>)}
    </div>
    <section className="nye-shared-beverages" aria-label="Included across all beverage packages">
      <h3>Included across all packages</h3>
      <div>{sharedBeverages.map(item => <p key={item.category}><strong>{item.category}</strong><span>{item.selections}</span></p>)}</div>
    </section>
    <div className="nye-beverage-notes"><h4>Please note</h4><p>{beverageAvailabilityNote}</p><p>{beverageExclusionsNote}</p></div>
  </div>;
}

export function TicketPriceGuide({ products, taxMode }: { products: TicketCatalog['products']; taxMode: TicketCatalog['taxMode'] }) {
  const tickets = products.filter(product => product.kind === 'ticket' && (product.pricePhases?.length ?? 0) > 1);
  const phases = Array.from(new Map(tickets.flatMap(product => (product.pricePhases ?? []).map(phase => [phase.id, phase] as const))).values());
  if (!tickets.length) return null;
  return <details className="nye-price-guide">
    <summary>View ticket prices by release</summary>
    <div className="nye-price-table-wrap" tabIndex={0} role="region" aria-label="Ticket price comparison by release">
      <table><caption>Standing tickets · Fan Pit & General{taxMode === 'inclusive' ? ' · All prices include taxes' : ''}</caption>
        <thead><tr><th scope="col">Ticket type</th>{phases.map(phase => <th scope="col" key={phase.id}>{phase.label}</th>)}</tr></thead>
        <tbody>{tickets.map(product => <tr key={product.id}><th scope="row">{product.name}</th>{phases.map(phase => {
          const price = product.pricePhases?.find(item => item.id === phase.id);
          return <td key={phase.id} className={product.tierId === phase.id ? 'current' : undefined}>{price ? money(price.pricePaise) : '—'}{product.tierId === phase.id && <span>Current release</span>}</td>;
        })}</tr>)}</tbody>
      </table>
    </div>
    <p className="nye-caption">Ticket prices apply to each release and are subject to availability. Only the current release can be booked. Table and sofa rates are fixed, with no ticket phases.</p>
  </details>;
}

export function VenueLayout() {
  return <figure className="nye-layout-figure">
    <a href={layoutPath} target="_blank" rel="noopener noreferrer" aria-label="Open the full-size first-floor venue layout in a new tab">
      <Image src={layoutPath} unoptimized alt="First-floor guest layout: Sofa Lounge S1 to S3, A Tables A1 to A18, B Tables B1 to B16 and C Tables C1 to C20, with Fan Pit Standing, General Standing, stage, bar, walkway, lift and stairs. Indicative layout, not to scale." width={1697} height={2400} sizes="(max-width: 760px) 100vw, 660px" style={{ width: '100%', height: 'auto' }} />
    </a>
    <figcaption><span>Indicative layout · Not to scale</span><a href={layoutPath} target="_blank" rel="noopener noreferrer">Open full-size layout ↗</a></figcaption>
  </figure>;
}

export function VenueGuide() {
  return <section id="venue" className="nye-guide-section nye-venue-guide" aria-labelledby="nye-venue-title">
    <div className="nye-venue-copy"><p className="nye-kicker">Find your spot</p><h2 id="nye-venue-title">A place for every plan.</h2><p>Explore the first floor, from the Fan Pit beside the stage to tables and the Sofa Lounge.</p><p>{standingAreaNote}</p>
      <ul className="nye-venue-legend">{venueSections.map(section => <li key={section.range}><strong>{section.name}</strong><span>{section.range}</span></li>)}</ul>
      <p className="nye-caption">The numbered locations are a guide. Bookings are made by package category, without selecting a specific table or sofa number.</p>
      <a className="nye-secondary" href={guestGuidePath} download>Download the guest guide PDF ↓</a>
    </div>
    <VenueLayout />
  </section>;
}
