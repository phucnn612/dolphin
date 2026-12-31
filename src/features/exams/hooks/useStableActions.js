import { useLayoutEffect, useState } from 'react';

function holder(actions) {
    let newest = actions;
    return {
        stable: Object.fromEntries(Object.keys(actions).map(name => [name, (...args) => newest[name](...args)])),
        update(next) { newest = next; },
    };
}

/** The same object on every render, whose functions always run the newest version of `actions`. */
export function useStableActions(actions) {
    const [held] = useState(() => holder(actions));
    useLayoutEffect(() => held.update(actions));
    return held.stable;
}
