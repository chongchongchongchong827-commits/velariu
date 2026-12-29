import { registerButton } from './src/host.js';
import { createPanel } from './src/ui.js';
import { describe } from './src/errors.js';

let installed,
    pending,
    generation = 0;
const get = () => globalThis.SillyTavern.getContext();

export function enable() {
    if (installed || pending) return pending;
    const ticket = ++generation;
    pending = (async () => {
        const [st, ai, engine, registry, secrets] = await Promise.all(
            [
                '/script.js',
                '/scripts/openai.js',
                '/scripts/extensions/regex/engine.js',
                '/scripts/extensions.js',
                '/scripts/secrets.js',
            ].map((path) => import(path).catch(() => null)),
        );
        if (ticket !== generation) return;
        const panel = createPanel({
            registry,
            secrets,
            entry: import.meta.url,
            get,
            avatar: () => st?.user_avatar,
            version: () => st?.displayVersion || '版本未知',
            modules: {
                engine,
                get manager() {
                    return ai?.promptManager;
                },
            },
        });
        try {
            const unregister = registerButton(get(), panel.open);
            installed = () => {
                unregister();
                panel.dispose();
            };
        } catch (error) {
            panel.dispose();
            throw error;
        }
    })()
        .catch((error) => {
            const view = describe(error);
            globalThis.toastr?.error(view.text + ' ' + view.detail);
        })
        .finally(() => {
            if (ticket === generation) pending = null;
        });
    return pending;
}
export function disable() {
    generation++;
    pending = null;
    installed?.();
    installed = null;
}
export const dispose = disable;
void enable();
