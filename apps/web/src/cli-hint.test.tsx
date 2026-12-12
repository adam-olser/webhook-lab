// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CliHint } from './CliHint';

afterEach(cleanup);

describe('CliHint', () => {
  it('says nothing until the package is published, so it never names a package that is not there', () => {
    render(<CliHint published={false} />);
    expect(screen.queryByText(/npx/)).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('gives the login command for this server, and a link to the docs', () => {
    render(<CliHint published />);
    expect(
      screen.getByText(`npx @webhook-lab/client login --url ${window.location.origin}`),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'client package docs' }).getAttribute('href')).toBe(
      '/docs/client-package',
    );
  });
});
