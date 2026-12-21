import { act, fireEvent, screen } from '@testing-library/react';
import type { CollectionPreset } from '@/generated/chronicle-contracts';

/** Walks the study creation wizard (recommendations, questionnaires, setup) to the full form with the chosen preset. */
export function passCreationWizard(preset: CollectionPreset = 'EIGHT_TYPES') {
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  if (preset === 'ORIGINAL_CHRONICLE') fireEvent.click(screen.getByRole('radio', { name: /^Original Chronicle/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Use This Setup' }));
}

/** Clicks a control whose handler settles a promise (a confirmation dialog's button) and lets the update land. */
export async function clickAndSettle(element: HTMLElement) {
  await act(async () => {
    fireEvent.click(element);
    await Promise.resolve();
  });
}
