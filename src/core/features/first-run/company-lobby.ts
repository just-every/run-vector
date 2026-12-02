import type { installedCompany } from './company';

export function companyLobby(response: Response, company: NonNullable<Awaited<ReturnType<typeof installedCompany>>>) {
  if (!response.ok || !response.body) return response;
  const href = company.email ? `mailto:${encodeURIComponent(company.email).replace('%40', '@')}` : company.website;
  const label = company.email ? 'Email support' : 'Visit company website';
  return new HTMLRewriter()
    .on('.lockup .word', { element: node => { node.setInnerContent(company.name); } })
    .on('.line', { element: node => { node.setInnerContent('This is a private workspace for issues and delivery.'); } })
    .on('.btn', { element: node => {
      node.setAttribute('href', node.getAttribute('href') === '/app' ? '/app/projects' : '/signin?returnTo=%2Fapp%2Fprojects');
      if (href) {
        const escaped = href.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
        node.after(`<p class="credit"><a href="${escaped}">${label}</a></p>`, { html: true });
      }
    } })
    .transform(response);
}
