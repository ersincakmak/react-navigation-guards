import assert from 'node:assert/strict';
import { beforeEach, describe, it, mock } from 'node:test';
import * as v7 from '@react-navigation/routers';
import v6 from 'routers-v6';
import pkg from '../dist/index.js';

const { createNavigationGuards, createNavigationCommitter, guardRouter } = pkg;

const flush = async () => {
  for (let i = 0; i < 30; i++) {
    await Promise.resolve();
  }
};
const names = (state) => state.routes.map((r) => r.name);

/** `ifOpen` against the real StackRouter of each supported React Navigation major. */
for (const [version, { StackRouter }] of [['6', v6], ['7', v7]]) {
  describe(`ifOpen on the StackRouter of React Navigation ${version}`, () => {
    let guards, router, state, options, guardRuns;

    const dispatch = (action) => {
      const next = router.getStateForAction(state, action, options);
      assert.notEqual(next, null, `${action.type} was not handled`);
      state = next;
    };
    const navigate = async (name, params) => {
      dispatch({ type: 'NAVIGATE', payload: { name, params } });
      await flush();
    };
    /** `home | form(personal)`, plus `status` on top when `deeper`. */
    const openForm = async ({ deeper = false } = {}) => {
      await navigate('form', { m: 'personal' });
      if (deeper) {
        await navigate('status', { id: 1 });
      }
      return state;
    };
    /** Navigate to `loan`, whose guard redirects to `form` with `ifOpen`. */
    const redirectToForm = async (ifOpen) => {
      guards.beforeEnter('loan', ({ redirect }) => redirect('form', { m: 'edu' }, { ifOpen }));
      await navigate('loan');
      return state;
    };

    beforeEach(() => {
      mock.method(console, 'warn', () => undefined);
      guardRuns = 0;
      guards = createNavigationGuards();
      guards.beforeEnter('form', ({ params, proceed }) => (guardRuns++, proceed(params)));
      const base = StackRouter({});
      router = { ...base, ...guardRouter(guards)(base) };
      options = { routeNames: ['home', 'loan', 'form', 'status'], routeParamList: {}, routeGetIdList: {} };
      state = router.getInitialState(options);
      guards.setCommitter(createNavigationCommitter({ dispatch }));
    });

    describe('the screen is the focused one', () => {
      for (const mode of [undefined, 'navigate', 'update']) {
        it(`${mode ?? 'default'}: params swapped, not mounted again`, async () => {
          const before = await openForm();
          const after = await redirectToForm(mode);
          assert.deepEqual(names(after), ['home', 'form']);
          assert.equal(after.routes[1].key, before.routes[1].key);
          assert.deepEqual(after.routes[1].params, { m: 'edu' });
        });
      }

      it('replace: a new route takes its place', async () => {
        const before = await openForm();
        const after = await redirectToForm('replace');
        assert.deepEqual(names(after), ['home', 'form']);
        assert.equal(after.index, 1);
        assert.equal(after.routes[0], before.routes[0]);
        assert.notEqual(after.routes[1].key, before.routes[1].key);
        assert.deepEqual(after.routes[1].params, { m: 'edu' });
      });

      it('keep: the state does not change', async () => {
        const before = await openForm();
        assert.equal(await redirectToForm('keep'), before);
      });

      it('push: a second one opens on top', async () => {
        const before = await openForm();
        const after = await redirectToForm('push');
        assert.deepEqual(names(after), ['home', 'form', 'form']);
        assert.equal(after.index, 2);
        assert.equal(after.routes[1], before.routes[1]);
        assert.deepEqual(after.routes[2].params, { m: 'edu' });
      });

      it('the function is told it is focused, with nothing above', async () => {
        const seen = [];
        await openForm();
        await redirectToForm((screen) => (seen.push(screen), 'keep'));
        assert.equal(seen[0].focused, true);
        assert.deepEqual(seen[0].above, []);
        assert.equal(seen[0].sameParams, false);
        assert.deepEqual(seen[0].openParams, { m: 'personal' });
      });
    });

    describe('the screen is further down the stack', () => {
      it(`navigate (default): ${version === '6' ? 'goes back to it' : 'opens a new one on top'}`, async () => {
        const before = await openForm({ deeper: true });
        const after = await redirectToForm(undefined);
        if (version === '6') {
          assert.deepEqual(names(after), ['home', 'form']);
          assert.equal(after.routes[1].key, before.routes[1].key);
          assert.deepEqual(after.routes[1].params, { m: 'edu' });
        } else {
          assert.deepEqual(names(after), ['home', 'form', 'status', 'form']);
          assert.equal(after.routes[1], before.routes[1]);
          assert.deepEqual(after.routes[3].params, { m: 'edu' });
        }
      });

      it('update: goes back to it and swaps its params', async () => {
        const before = await openForm({ deeper: true });
        const after = await redirectToForm('update');
        assert.deepEqual(names(after), ['home', 'form']);
        assert.equal(after.index, 1);
        assert.equal(after.routes[1].key, before.routes[1].key);
        assert.deepEqual(after.routes[1].params, { m: 'edu' });
      });

      it('replace: goes back to it and mounts it again', async () => {
        const before = await openForm({ deeper: true });
        const after = await redirectToForm('replace');
        assert.deepEqual(names(after), ['home', 'form']);
        assert.equal(after.index, 1);
        assert.notEqual(after.routes[1].key, before.routes[1].key);
        assert.deepEqual(after.routes[1].params, { m: 'edu' });
      });

      it('keep: goes back to it and leaves it as it is', async () => {
        const before = await openForm({ deeper: true });
        const after = await redirectToForm('keep');
        assert.deepEqual(names(after), ['home', 'form']);
        assert.equal(after.index, 1);
        assert.equal(after.routes[1], before.routes[1]);
      });

      it('push: the stack stays and a new one opens on top', async () => {
        const before = await openForm({ deeper: true });
        const after = await redirectToForm('push');
        assert.deepEqual(names(after), ['home', 'form', 'status', 'form']);
        assert.equal(after.index, 3);
        assert.equal(after.routes[1], before.routes[1]);
        assert.equal(after.routes[2], before.routes[2]);
        assert.deepEqual(after.routes[3].params, { m: 'edu' });
      });

      it('the function is told what is above it and can choose per case', async () => {
        const seen = [];
        const before = await openForm({ deeper: true });
        const after = await redirectToForm((screen) => (seen.push(screen), screen.focused ? 'replace' : 'push'));
        assert.equal(seen[0].focused, false);
        assert.deepEqual(seen[0].above, ['status']);
        assert.deepEqual(names(after), ['home', 'form', 'status', 'form']);
        assert.equal(after.routes[1], before.routes[1]);
      });
    });

    it('the guard of the screen runs before every one of these opens', async () => {
      await openForm();
      assert.equal(guardRuns, 1);
      await redirectToForm('replace');
      assert.equal(guardRuns, 2);
      await redirectToForm('push');
      assert.equal(guardRuns, 3);
    });

    it('proceed with ifOpen: a navigate to the open screen mounts it again', async () => {
      guards.beforeEnter('form', ({ params, proceed }) =>
        proceed(params, { ifOpen: ({ sameParams }) => (sameParams ? 'keep' : 'replace') }),
      );
      const before = await openForm();
      await navigate('form', { m: 'personal' });
      assert.equal(state, before);
      await navigate('form', { m: 'edu' });
      assert.deepEqual(names(state), ['home', 'form']);
      assert.notEqual(state.routes[1].key, before.routes[1].key);
      assert.deepEqual(state.routes[1].params, { m: 'edu' });
    });

    it('the screen is not open: it opens as usual', async () => {
      const after = await redirectToForm('replace');
      assert.deepEqual(names(after), ['home', 'form']);
      assert.deepEqual(after.routes[1].params, { m: 'edu' });
    });
  });
}
