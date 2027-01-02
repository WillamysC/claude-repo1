// Regras que a ferramenta consegue conferir sozinha (ver CLAUDE.md na raiz). Estilo visual fica com o Prettier.
import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist/", "node_modules/", "painel-web/", "admin-web/", "entrar-web/", "inicio-web/", "scripts/"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["src/**/*.ts", "test/**/*.ts"],
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/explicit-function-return-type": ["error", { allowExpressions: true, allowTypedFunctionExpressions: true }],
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", destructuredArrayIgnorePattern: "^_" },
      ],
      "max-lines": ["error", { max: 500, skipBlankLines: true, skipComments: true }],
      "max-depth": ["error", 2],
      // Meta de 4-20 linhas; aviso (não erro) porque registros de ferramenta MCP carregam descrições longas.
      "max-lines-per-function": ["warn", { max: 25, skipBlankLines: true, skipComments: true, IIFEs: true }],
    },
  },
  {
    // describe/it são funções longas por natureza; ajudantes locais de teste podem ter o retorno inferido.
    files: ["test/**/*.ts"],
    rules: { "max-lines-per-function": "off", "@typescript-eslint/explicit-function-return-type": "off" },
  },
);
