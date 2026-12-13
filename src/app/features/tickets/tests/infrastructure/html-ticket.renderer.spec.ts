import { HtmlTicketRenderer } from '../../infrastructure/renderers/html-ticket.renderer';
import { TicketDocumentBuilder } from '../../domain/builders/ticket-document.builder';
import { CustomerAccountPolicy, KitchenOrderPolicy } from '../../domain/policies/ticket.policy';
import { MOCK_HAMBURGER_ORDER } from '../fixtures/order.fixtures';

describe('HtmlTicketRenderer (Deterministic Markup Generation)', () => {
  let renderer: HtmlTicketRenderer;

  beforeEach(() => {
    renderer = new HtmlTicketRenderer();
  });

  it('should render RenderOutput with mediaType text/html and complete HTML shell', () => {
    const doc = TicketDocumentBuilder.build(MOCK_HAMBURGER_ORDER, { policy: CustomerAccountPolicy });
    const output = renderer.render(doc);

    expect(output.mediaType).toBe('text/html');
    expect(output.payload).toContain('<!DOCTYPE html>');
    expect(output.payload).toContain('ORDEN #24');
    expect(output.payload).toContain('Hamburguesa Nórdika Doble');
    expect(output.payload).toContain('$215.00');
  });

  it('should render HTML fragment matching kitchen policy without totals or prices', () => {
    const doc = TicketDocumentBuilder.build(MOCK_HAMBURGER_ORDER, { policy: KitchenOrderPolicy });
    const html = renderer.renderHtmlFragment(doc);

    expect(html).toContain('kitchen-ticket');
    expect(html).toContain('*** COCINA ***');
    expect(html).toContain('Hamburguesa Nórdika Doble');
    expect(html).not.toContain('TOTAL');
    expect(html).not.toContain('¡Gracias por su preferencia!');
  });

  it('should include customer details and modifiers in fragment', () => {
    const doc = TicketDocumentBuilder.build(MOCK_HAMBURGER_ORDER, { policy: CustomerAccountPolicy });
    const html = renderer.renderHtmlFragment(doc);

    expect(html).toContain('Carlos Gardel');
    expect(html).toContain('555-123456');
    expect(html).toContain('Tocineta Extra');
    expect(html).toContain('Término medio, por favor');
  });

  it('should format styles and width correctly for pos80 profile', () => {
    const doc = TicketDocumentBuilder.build(MOCK_HAMBURGER_ORDER, { policy: CustomerAccountPolicy });
    const output = renderer.render(doc, {
      destination: 'web',
      profile: 'pos80',
      widthCharacters: 42
    });

    expect(output.payload).toContain('72mm');
    expect(output.payload).toContain('80mm auto');
  });

  it('should render custom stationTitle and roundLabel in kitchen fragment and keep *** COCINA *** fallback', async () => {
    const { TicketLayoutCompiler } = await import('../../domain/compilers/ticket-layout.compiler');

    const customDoc = TicketDocumentBuilder.build(MOCK_HAMBURGER_ORDER, {
      policy: KitchenOrderPolicy,
      stationTitle: '*** PARRILLA ***',
      roundLabel: 'ADICIONAL · RONDA 2',
    });
    const customHtml = renderer.renderHtmlFragment(customDoc);
    expect(customHtml).toContain('*** PARRILLA ***');
    expect(customHtml).toContain('ADICIONAL · RONDA 2');
    expect(customHtml).not.toContain('*** COCINA ***');

    const compiledCustom = TicketLayoutCompiler.compile(customDoc);
    expect(compiledCustom.nodes.some((n) => n.type === 'badge' && n.text === '*** PARRILLA ***')).toBeTrue();
    expect(compiledCustom.nodes.some((n) => n.type === 'badge' && n.text === 'ADICIONAL · RONDA 2')).toBeTrue();

    const fallbackDoc = TicketDocumentBuilder.build(MOCK_HAMBURGER_ORDER, {
      policy: KitchenOrderPolicy,
    });
    const compiledFallback = TicketLayoutCompiler.compile(fallbackDoc);
    expect(compiledFallback.nodes.some((n) => n.type === 'badge' && n.text === '*** COCINA ***')).toBeTrue();
  });
});

