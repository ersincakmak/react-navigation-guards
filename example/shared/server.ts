// A pretend backend. The switches on the Home screen change what it answers,
// so every outcome of the guards can be produced by hand.
import type { OpenMode } from 'react-navigation-guards';
import { createStore } from './store';

/** What the loan service answers when the `Loan` guard asks. */
export type LoanAnswer = 'eligible' | 'active application' | 'campaign only' | 'rejected' | 'error' | 'slow';

/** `ifOpen` of the `Form` guard: a fixed mode, or the function in guards.ts. */
export type IfOpenChoice = OpenMode | 'by case';

export interface Settings {
  /** The access map: every screen of the app, `true` = may open. Navigators are not listed. */
  access: Record<string, boolean>;
  loanAnswer: LoanAnswer;
  ifOpen: IfOpenChoice;
}

const initialSettings = (): Settings => ({
  access: { Home: true, Campaigns: true, Reports: true, Loan: true, LoanStatus: true, Form: true, Detail: true },
  loanAnswer: 'eligible',
  ifOpen: 'navigate',
});

export const settings = createStore<Settings>(initialSettings());
export const resetSettings = () => settings.set(initialSettings());

const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(new Error('aborted'));
    });
  });

export const server = {
  /** GET /navigation/access */
  async fetchAccess(): Promise<Record<string, boolean>> {
    await wait(300);
    return { ...settings.get().access };
  },

  /** GET /loan/status */
  async loanStatus(signal: AbortSignal) {
    const answer = settings.get().loanAnswer;
    await wait(answer === 'slow' ? 5000 : 700, signal);
    if (answer === 'error') {
      throw new Error('The loan service is down');
    }
    return {
      eligible: answer === 'eligible',
      activeApplicationId: answer === 'active application' ? 7 : undefined,
      campaignOnly: answer === 'campaign only',
      offer: '4.9% for 24 months',
    };
  },
};
