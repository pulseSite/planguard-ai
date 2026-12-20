import { createRoot, type Root } from 'react-dom/client';
import maplibreCss from 'maplibre-gl/dist/maplibre-gl.css?inline';
import appCss from './styles/app.css?inline';
import { App, type AppConfig } from './App';

const FONT_HREF = 'https://fonts.googleapis.com/css2?family=Heebo:wght@400;500;600;700;800&display=swap';

/**
 * <planguard-app api-base="https://api.example" supabase-url="…" supabase-anon-key="…" theme="dark|light">
 * Self-contained custom element (Shadow DOM). Works inside a Wix Custom Element or any page.
 * It holds no secrets: the anon key is public by design; all access is enforced by the API + RLS.
 */
class PlanGuardElement extends HTMLElement {
  private root?: Root;
  static get observedAttributes() { return ['theme']; }

  connectedCallback() {
    if (this.root) return;
    if (!document.querySelector(`link[href="${FONT_HREF}"]`)) {
      const l = document.createElement('link');
      l.rel = 'stylesheet';
      l.href = FONT_HREF;
      document.head.appendChild(l);
    }
    const shadow = this.shadowRoot ?? this.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `:host{display:block;height:100%;min-height:560px}${maplibreCss}\n${appCss}`;
    const mount = document.createElement('div');
    mount.style.height = '100%';
    shadow.append(style, mount);
    this.root = createRoot(mount);
    this.render();
  }

  attributeChangedCallback() { if (this.root) this.render(); }

  disconnectedCallback() { this.root?.unmount(); this.root = undefined; this.shadowRoot?.replaceChildren(); }

  private render() {
    const a = (n: string) => this.getAttribute(n) ?? undefined;
    const config: AppConfig = {
      apiBase: a('api-base') ?? '',
      supabaseUrl: a('supabase-url'),
      supabaseAnonKey: a('supabase-anon-key'),
      devToken: import.meta.env.DEV ? a('dev-token') : undefined,
      theme: a('theme') === 'light' ? 'light' : 'dark',
      basemapDark: a('basemap-style-dark') ?? 'https://tiles.openfreemap.org/styles/dark',
      basemapLight: a('basemap-style-light') ?? 'https://tiles.openfreemap.org/styles/positron',
    };
    this.root!.render(<App config={config} />);
  }
}

if (!customElements.get('planguard-app')) customElements.define('planguard-app', PlanGuardElement);
