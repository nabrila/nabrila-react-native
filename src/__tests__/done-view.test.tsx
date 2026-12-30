import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { flowStrings } from '../flow-strings';
import { DoneView } from '../flow/DoneView';
import type { UploadResult } from '../core';

// The screen after a report goes out: the link is copied on its own and never shown.

const s = flowStrings('en');
const result = { id: 'rep_1', link: 'https://nabrila.com/r/rep_1#k=SarKsecret' } as UploadResult;

describe('DoneView', () => {
  it('copies the link on its own and offers Share and Close', async () => {
    const copySecret = jest.fn(async () => true);
    const onClose = jest.fn();
    await render(
      <DoneView
        s={s}
        link={result.link}
        result={result}
        copySecret={copySecret}
        onClose={onClose}
      />
    );
    expect(await screen.findByText(s.linkCopiedAuto)).toBeTruthy();
    expect(copySecret).toHaveBeenCalledWith(result.link);
    expect(screen.queryByText(/#k=/)).toBeNull();
    expect(screen.queryByLabelText(s.copy)).toBeNull();
    expect(screen.getByLabelText(s.share)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText(s.close));
    expect(onClose).toHaveBeenCalled();
  });

  it('a refused clipboard offers Copy link instead', async () => {
    const copySecret = jest.fn(async () => false);
    await render(
      <DoneView
        s={s}
        link={result.link}
        result={result}
        copySecret={copySecret}
        onClose={() => {}}
      />
    );
    const copy = await screen.findByLabelText(s.copy);
    copySecret.mockImplementation(async () => true);
    await fireEvent.press(copy);
    expect(await screen.findByText(s.linkCopiedAuto)).toBeTruthy();
    expect(copySecret).toHaveBeenCalledTimes(2);
  });

  it('while the report is being sent the link is there and the check waits', async () => {
    const copySecret = jest.fn(async () => true);
    const view = (sent: UploadResult | null, changed = false) => (
      <DoneView
        s={s}
        link={result.link}
        result={sent}
        changed={changed}
        copySecret={copySecret}
        onClose={() => {}}
      />
    );
    const { rerender } = await render(view(null));
    expect(await screen.findByText(s.linkCopiedAuto)).toBeTruthy();
    expect(screen.getByText(s.sending)).toBeTruthy();
    expect(screen.getByText(s.linkSending)).toBeTruthy();
    expect(screen.getByLabelText(s.share)).toBeTruthy();
    await rerender(view(result));
    expect(screen.getByText(s.linkReady)).toBeTruthy();
    expect(screen.queryByText(s.linkSending)).toBeNull();
    // The same link: it is not copied over what they copied since.
    expect(copySecret).toHaveBeenCalledTimes(1);
    await rerender(view(result, true));
    expect(screen.getByText(s.linkChanged)).toBeTruthy();
  });

  it('without a native copy it only offers Share', async () => {
    await render(
      <DoneView
        s={s}
        link={result.link}
        result={result}
        copySecret={undefined}
        onClose={() => {}}
      />
    );
    expect(screen.queryByText(s.linkCopiedAuto)).toBeNull();
    expect(screen.queryByLabelText(s.copy)).toBeNull();
    expect(screen.getByLabelText(s.share)).toBeTruthy();
  });
});
