import { HydrationUnit } from '../../../../base/hydration/unit'
import { productConfig } from '../../config'
import { BrandMark } from './brand-mark'
import { links } from './links'

/** The footer on every public page: the lockup, the same links as the header and the licence. Like the header, it drops
 *  Sign in on pages for someone already signed in. */
export function SiteFooter({ signIn = true, contract = false }: { signIn?: boolean; contract?: boolean }) {
  return (
    <HydrationUnit>
      <footer className="vx-footer">
        <div className="vx-wrap">
          <div className="vx-footer-row">
            <a className="vx-brand vx-brand--small" href={links.home} aria-label={`${productConfig.productName} home`}>
              <BrandMark />
              <span className="vx-brand-name">{productConfig.productName}</span>
            </a>
            <nav aria-label="Footer">
              <a href={links.docs}>Docs</a>
              {contract ? <a href={links.contract}>Contract</a> : null}
              <a href={links.source}>Source</a>
              {signIn ? <a href={links.signIn}>Sign in</a> : null}
              <a className="vx-pill vx-pill--outline" href={links.licence}>MIT licence</a>
            </nav>
          </div>
        </div>
      </footer>
    </HydrationUnit>
  )
}
