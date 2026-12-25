/*
 * ESLint: Fehler finden, nicht Stil erzwingen. Die Erweiterung besteht aus
 * Modulen (Hintergrunddienst, Seiten der Erweiterung) und aus klassischen
 * Skripten (Inhaltsskripte, die sich eine Welt teilen).
 */
import js from '@eslint/js';
import globals from 'globals';

const rules = {
    ...js.configs.recommended.rules,
    'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none', varsIgnorePattern: '^_' }],
    'no-empty': ['error', { allowEmptyCatch: true }],
    'no-var': 'error',
    'prefer-const': ['error', { destructuring: 'all' }],
    eqeqeq: ['error', 'always', { null: 'ignore' }],
    'no-implicit-globals': 'off',
    // Kein Text der Seite oder des Servers wird als Code ausgeführt.
    'no-eval': 'error',
    'no-implied-eval': 'error',
    'no-new-func': 'error',
};

export default [
    { ignores: ['node_modules/', 'dist/', 'extension/lib/psl-data.js', 'docs/'] },
    {
        // Module: Hintergrunddienst und Seiten der Erweiterung
        files: ['extension/background.js', 'extension/bg/**/*.js', 'extension/lib/**/*.js', 'extension/lang/**/*.js', 'extension/popup/**/*.js',
            'extension/popup.js', 'extension/options.js', 'extension/unlock.js', 'extension/inpage.js'],
        languageOptions: { ecmaVersion: 2023, sourceType: 'module', globals: { ...globals.browser, ...globals.serviceworker, chrome: 'readonly', VaultGen: 'readonly' } },
        rules,
    },
    {
        // Klassische Skripte: Inhaltsskripte, Zwischenablage, Passwortgenerator
        files: ['extension/content/**/*.js', 'extension/passkey-bridge.js', 'extension/passkey-page.js', 'extension/generator.js', 'extension/offscreen.js'],
        languageOptions: { ecmaVersion: 2023, sourceType: 'script', globals: { ...globals.browser, chrome: 'readonly', VaultFields: 'writable', VaultFrames: 'writable', VaultGen: 'writable' } },
        // Diese Dateien teilen sich über `var` einen Namen je Welt (VaultFields, VaultFrames, VaultGen).
        rules: { ...rules, 'no-var': 'off', 'no-redeclare': ['error', { builtinGlobals: false }], 'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none', varsIgnorePattern: '^(_|Vault[A-Z])' }] },
    },
    {
        files: ['tests/**/*.js', 'tools/**/*.js'],
        languageOptions: { ecmaVersion: 2023, sourceType: 'commonjs', globals: { ...globals.node, ...globals.browser, chrome: 'readonly' } },
        rules: { ...rules, 'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none', varsIgnorePattern: '^_' }] },
    },
    {
        files: ['tests/**/*.mjs', 'tools/**/*.mjs', 'eslint.config.mjs'],
        languageOptions: { ecmaVersion: 2023, sourceType: 'module', globals: { ...globals.node } },
        rules,
    },
];
