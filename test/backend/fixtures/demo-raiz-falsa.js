// Pré-carga (node -r) do demo-isolada.test.js (fase 4, D0b): troca a pasta do programa em
// que o servidor procura as pastas de verdade (o iclass-pastas.json do pacote) por uma pasta
// de mentira, ICLASS_TEST_RAIZ_FALSA. Assim o teste sobe o servidor de verdade (node
// backend/server.js, como o ligarIclassV3.bat, ou o startServer, como a e2e) com uma pasta
// de dados "de verdade" temporária, sem nunca apontar para a pasta data/ do repositório.
// As pastas em uso (ICLASS_DATA_DIR e as outras) continuam as do ambiente.
const runtimePaths = require('../../../backend/runtimePaths.js');

if (process.env.ICLASS_TEST_RAIZ_FALSA) runtimePaths.PROJECT_ROOT = process.env.ICLASS_TEST_RAIZ_FALSA;
