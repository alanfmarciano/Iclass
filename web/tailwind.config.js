/** Tailwind mapeado para os tokens do Design System (CSS variables).
 *  Assim o mesmo componente funciona em dark e light apenas trocando as vars. */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        bg: 'var(--bg)',
        surface: 'var(--surface)',
        'surface-2': 'var(--surface-2)',
        'surface-raised': 'var(--surface-raised)',
        'surface-glass': 'var(--surface-glass)',
        border: 'var(--border)',
        // Limite de campo (border-border-input) e trilho do Switch desligado (bg-switch-off),
        // com 3:1 sobre os fundos (fase 4, B10; contrato C-TOKENS, WCAG 1.4.11).
        'border-input': 'var(--border-input)',
        'switch-off': 'var(--switch-off)',
        text: 'var(--text)',
        muted: 'var(--text-muted)',
        subtle: 'var(--text-subtle)',
        primary: { DEFAULT: 'var(--primary)', hover: 'var(--primary-hover)', fg: 'var(--primary-fg)', soft: 'var(--primary-soft)' },
        // -fg: texto sobre o semântico cheio (bg-danger text-danger-fg); nunca text-white
        // (contrato C-TOKENS, test/backend/contrato-acessibilidade.test.js).
        success: { DEFAULT: 'var(--success)', soft: 'var(--success-soft)', fg: 'var(--success-fg)' },
        danger: { DEFAULT: 'var(--danger)', soft: 'var(--danger-soft)', fg: 'var(--danger-fg)' },
        warning: { DEFAULT: 'var(--warning)', soft: 'var(--warning-soft)', fg: 'var(--warning-fg)' },
        info: { DEFAULT: 'var(--info)', soft: 'var(--info-soft)', fg: 'var(--info-fg)' },
        early: { DEFAULT: 'var(--early)', soft: 'var(--early-soft)', fg: 'var(--early-fg)' },
        // Anel de foco (contrato C-FOCO): ring-focus, outline-focus.
        focus: 'var(--focus-ring)',
      },
      // Texto na cor da escola (fase 4, F2a; contrato C-TOKENS): text-primary usa
      // --primary-text, que passa de 4,6:1 nos dois temas (tokens.css); bg-primary,
      // border-primary e ring-primary continuam com a cor exata da escola. O hover do texto
      // se aproxima da cor do texto comum, então o contraste só sobe.
      textColor: {
        primary: {
          DEFAULT: 'var(--primary-text)',
          hover: 'color-mix(in srgb, var(--primary-text) 78%, var(--text))',
          fg: 'var(--primary-fg)',
          soft: 'var(--primary-soft)',
        },
      },
      // Fonte só em rem (fase 4, F2b; ACS-09): acompanha o zoom de texto do navegador e a
      // escala de fonte do aluno (data-font-scale). text-2xs = os 11 px de antes, só o
      // tamanho (sem line-height, como o text-[11px] que substitui); texto informativo
      // menor que isso usa text-xs (12 px, o piso). text-[Npx] é proibido
      // (test/backend/contrato-acessibilidade.test.js).
      fontSize: { '2xs': '0.6875rem' },
      borderRadius: { sm: '8px', md: '12px', lg: '16px', xl: '22px' },
      fontFamily: { sans: ['Inter', 'system-ui', 'sans-serif'], mono: ['JetBrains Mono', 'monospace'] },
      boxShadow: {
        sm: 'var(--shadow-card)',
        md: '0 16px 38px rgba(0,0,0,.16)',
        lg: 'var(--shadow-float)',
      },
    },
  },
  plugins: [],
}
