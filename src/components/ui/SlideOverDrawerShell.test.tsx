import assert from 'node:assert/strict';
import test from 'node:test';
import { createComponentTestHarness, fireEvent, render, screen } from '../../test/domTestHarness';
import { SlideOverDrawerShell } from './SlideOverDrawerShell';

test('SlideOverDrawerShell returns null when closed and renders accessible dialog surface when open', () => {
  const harness = createComponentTestHarness();
  try {
    const { rerender, container } = render(
      <SlideOverDrawerShell
        isOpen={false}
        onClose={() => {}}
        titleId="test-drawer-title"
        title="Test Drawer"
        closeButtonAriaLabel="Close test drawer"
        widthClassName="sm:w-[460px]"
        surfaceTestId="test-drawer-surface"
        headerTestId="test-drawer-header"
      >
        <div>Body content</div>
      </SlideOverDrawerShell>,
    );

    assert.equal(container.innerHTML, '');
    assert.equal(screen.queryByRole('dialog'), null);

    rerender(
      <SlideOverDrawerShell
        isOpen={true}
        onClose={() => {}}
        titleId="test-drawer-title"
        title="Test Drawer"
        headerContent={<p>Subtitle text</p>}
        closeButtonAriaLabel="Close test drawer"
        widthClassName="sm:w-[460px]"
        id="test-drawer-id"
        surfaceTestId="test-drawer-surface"
        headerTestId="test-drawer-header"
      >
        <div>Body content</div>
      </SlideOverDrawerShell>,
    );

    const dialog = screen.getByRole('dialog', { name: 'Test Drawer' });
    assert.equal(dialog.id, 'test-drawer-id');
    assert.equal(dialog.getAttribute('aria-modal'), 'true');
    assert.equal(dialog.getAttribute('tabindex'), '-1');
    assert.equal(screen.getByTestId('test-drawer-surface'), dialog);
    assert.equal(dialog.classList.contains('sm:w-[460px]'), true);
    assert.equal(dialog.classList.contains('max-h-full'), true);
    assert.equal(dialog.classList.contains('short-viewport:max-h-full'), true);
    assert.equal(dialog.classList.contains('overflow-y-auto'), true);
    assert.equal(dialog.classList.contains('overscroll-contain'), true);

    const overlay = dialog.parentElement as HTMLElement;
    assert.equal(overlay.getAttribute('role'), 'presentation');
    assert.equal(overlay.classList.contains('z-[60]'), true);

    const header = screen.getByTestId('test-drawer-header');
    assert.match(header.className, /env\(safe-area-inset-top\)/);
    assert.equal(header.classList.contains('short-viewport:py-2'), true);
    assert.ok(screen.getByText('Subtitle text'));
    assert.ok(screen.getByText('Body content'));

    const closeBtn = screen.getByRole('button', { name: 'Close test drawer' });
    assert.equal(closeBtn.classList.contains('min-h-[44px]'), true);
    assert.equal(closeBtn.classList.contains('desktop-shell:min-h-[36px]'), true);
  } finally {
    harness.cleanup();
  }
});

test('SlideOverDrawerShell dismisses via Escape, backdrop click, and close button, and honors onEscapeClose override', () => {
  const harness = createComponentTestHarness();
  try {
    let closeCalls = 0;
    let escapeCalls = 0;

    const { container, rerender } = render(
      <SlideOverDrawerShell
        isOpen={true}
        onClose={() => {
          closeCalls += 1;
        }}
        titleId="dismiss-drawer-title"
        title="Dismiss Drawer"
        closeButtonAriaLabel="Close dismiss drawer"
        widthClassName="sm:w-[460px]"
      >
        <div>Body</div>
      </SlideOverDrawerShell>,
    );

    fireEvent.keyDown(document, { key: 'Escape' });
    assert.equal(closeCalls, 1);

    const backdrop = container.querySelector('[aria-hidden="true"]') as HTMLElement;
    assert.ok(backdrop);
    fireEvent.click(backdrop);
    assert.equal(closeCalls, 2);

    fireEvent.click(screen.getByRole('button', { name: 'Close dismiss drawer' }));
    assert.equal(closeCalls, 3);

    rerender(
      <SlideOverDrawerShell
        isOpen={true}
        onClose={() => {
          closeCalls += 1;
        }}
        onEscapeClose={() => {
          escapeCalls += 1;
        }}
        titleId="dismiss-drawer-title"
        title="Dismiss Drawer"
        closeButtonAriaLabel="Close dismiss drawer"
        widthClassName="sm:w-[460px]"
      >
        <div>Body</div>
      </SlideOverDrawerShell>,
    );

    fireEvent.keyDown(document, { key: 'Escape' });
    assert.equal(escapeCalls, 1);
    assert.equal(closeCalls, 3);

    fireEvent.click(backdrop);
    assert.equal(closeCalls, 4);
    assert.equal(escapeCalls, 1);
  } finally {
    harness.cleanup();
  }
});

test('SlideOverDrawerShell traps Tab and Shift+Tab focus within the dialog surface', () => {
  const harness = createComponentTestHarness();
  try {
    render(
      <SlideOverDrawerShell
        isOpen={true}
        onClose={() => {}}
        titleId="trap-drawer-title"
        title="Focus Trap Drawer"
        closeButtonAriaLabel="Close trap drawer"
        widthClassName="sm:w-[460px]"
      >
        <div>
          <button type="button">Action One</button>
          <button type="button">Action Two</button>
        </div>
      </SlideOverDrawerShell>,
    );

    const dialog = screen.getByRole('dialog');
    const closeBtn = screen.getByRole('button', { name: 'Close trap drawer' });
    const lastBtn = screen.getByRole('button', { name: 'Action Two' });

    lastBtn.focus();
    assert.equal(document.activeElement, lastBtn);
    fireEvent.keyDown(dialog, { key: 'Tab' });
    assert.equal(document.activeElement, closeBtn);

    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    assert.equal(document.activeElement, lastBtn);
  } finally {
    harness.cleanup();
  }
});

test('SlideOverDrawerShell renders mobileSheet bottom-sheet classes and short-viewport hidden grab handle', () => {
  const harness = createComponentTestHarness();
  try {
    render(
      <SlideOverDrawerShell
        isOpen={true}
        onClose={() => {}}
        titleId="sheet-drawer-title"
        title="Mobile Sheet Drawer"
        closeButtonAriaLabel="Close mobile sheet"
        widthClassName="sm:max-w-[420px]"
        mobileSheet
      >
        <div>Sheet content</div>
      </SlideOverDrawerShell>,
    );

    const dialog = screen.getByRole('dialog');
    const tokens = dialog.className.split(/\s+/);
    assert.ok(tokens.includes('max-h-[92dvh]'));
    assert.ok(tokens.includes('short-viewport:max-h-full'));
    assert.ok(tokens.includes('rounded-t-2xl'));
    assert.ok(tokens.includes('sm:rounded-none'));
    assert.ok(tokens.includes('overflow-y-auto'));
    assert.ok(tokens.includes('overscroll-contain'));

    const grabHandle = dialog.querySelector('.short-viewport\\:hidden');
    assert.ok(grabHandle, 'Expected mobile grab handle hidden on short viewports');
  } finally {
    harness.cleanup();
  }
});
