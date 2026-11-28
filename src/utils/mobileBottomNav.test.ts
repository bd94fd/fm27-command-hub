import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MobileBottomNav } from '../components/MobileBottomNav';
import type { AppActiveTabId } from './mobileNavHelpers';

const renderNav = (activeTab: AppActiveTabId, isMoreOpen = false) =>
  renderToStaticMarkup(
    React.createElement(MobileBottomNav, {
      activeTab,
      isMoreOpen,
      onSelectPrimaryTab: () => {},
      onScrollToTop: () => {},
      onToggleMore: () => {},
      onCloseMore: () => {},
    })
  );

const moreButton = (html: string) =>
  html
    .split('<button')
    .find((chunk) => chunk.includes('>More</span>'))
    ?.slice(0, 900) ?? '';

test('the More button announces itself as the current page on Staff and Matches', () => {
  assert.match(moreButton(renderNav('staff')), /aria-current="page"/);
  assert.match(moreButton(renderNav('matches')), /aria-current="page"/);
});

test('an open More sheet keeps the current page behind it', () => {
  const synced = moreButton(renderNav('sync'));
  assert.doesNotMatch(synced, /aria-current/);
  assert.match(synced, /aria-expanded="false"/);

  const opened = moreButton(renderNav('squad', true));
  assert.doesNotMatch(opened, /aria-current/);
  assert.match(opened, /aria-expanded="true"/);

  const staffOpened = moreButton(renderNav('staff', true));
  assert.match(staffOpened, /aria-current="page"/);
  assert.match(staffOpened, /aria-expanded="true"/);
});
