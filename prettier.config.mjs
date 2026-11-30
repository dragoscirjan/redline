import config from '@tempel/prettier';

// Infer the parser per file; the shared TypeScript default is unsuitable for a mixed-language repository.
const projectConfig = { ...config };
delete projectConfig.parser;

export default projectConfig;
