import { HydrationUnit } from '../../../../base/hydration/unit'
import type { ReactNode } from 'react'
import { productConfig } from '../../config'
import { SitePage } from '../shell/site-page'

type DoorProps = {
  children: ReactNode
  /** One drawing beside the copy, as in the hero; none on a page that only reports a state. */
  drawing?: ReactNode
  signIn?: boolean
}

/**
 * The public pages a person passes through on the way into the app (sign-in, first-run setup, page not found): the
 * hero's column and rhythm on the left, one drawing on its construction on the right (12ui picks in the brand-vector-s3
 * evidence: pick-signin-A.png, pick-setup-C.png).
 */
export function Door({ children, drawing, signIn = false }: DoorProps) {
  return (
    <SitePage signIn={signIn} productName={productConfig.productName} className="vx-door-page">
      <HydrationUnit>
        <section className={`vx-door${drawing ? '' : ' vx-door--plain'}`}>
          <div className="vx-wrap vx-door-grid">
            <div className="vx-door-copy">{children}</div>
            {drawing ? <div className="vx-door-art">{drawing}</div> : null}
          </div>
        </section>
      </HydrationUnit>
      {productConfig.showPoweredByCredit ? (
        <HydrationUnit>
          <p className="vx-wrap vx-door-credit">
            Powered by {productConfig.productName} · <a href="https://runeditrun.com">runeditrun.com</a>
          </p>
        </HydrationUnit>
      ) : null}
    </SitePage>
  )
}
