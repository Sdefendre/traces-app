const providerEndpoint = /^https:\/\/api\.(?:anthropic\.com\/v1\/messages|(?:openai\.com|x\.ai)\/v1\/chat\/completions)(?:[?#]|$)/;
const geminiEndpoint = /^https:\/\/generativelanguage\.googleapis\.com\/v1(?:beta)?\/models\/[^/?#:]+:generateContent(?:[?#]|$)/;
const ollamaEndpoint = /^https?:\/\/(?:[^/?#]+:11434|ollama(?::\d+)?)\/api\/chat(?:[?#]|$)/;
const ollamaPath = /^\/api\/chat(?:[?#]|$)/;
const builderName = /^toolsFor(?:OpenAI|Anthropic|Gemini)$/;

function isProviderEndpoint(url) {
  return typeof url === 'string' && (
    providerEndpoint.test(url) || geminiEndpoint.test(url) || ollamaEndpoint.test(url)
  );
}

function isFunctionExpression(node) {
  while (node && ['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'TSTypeAssertion'].includes(node.type)) {
    node = node.expression;
  }
  return node?.type === 'ArrowFunctionExpression' || node?.type === 'FunctionExpression';
}

const sharedChatLoop = {
  meta: {
    schema: [],
    messages: {
      endpoint: 'Provider chat loops live in shared/chat-providers.ts. Call the shared provider runner with your own executeTool.',
      builder: 'Named chat tool builders live in shared/chat-providers.ts. Import the builder from there.',
    },
  },
  create(context) {
    return {
      Literal(node) {
        if (isProviderEndpoint(node.value)) context.report({ node, messageId: 'endpoint' });
      },
      TemplateLiteral(node) {
        const url = node.quasis.map(part => part.value.cooked).join('__expression__');
        const [base] = node.expressions;
        const configuredOllama = node.expressions.length === 1
          && node.quasis[0].value.cooked === ''
          && base.type === 'Identifier'
          && /^(?:endpoint|ollamaEndpoint)$/.test(base.name)
          && ollamaPath.test(node.quasis[1].value.cooked);
        if (isProviderEndpoint(url) || configuredOllama) {
          context.report({ node, messageId: 'endpoint' });
        }
      },
      FunctionDeclaration(node) {
        if (builderName.test(node.id?.name)) context.report({ node, messageId: 'builder' });
      },
      VariableDeclarator(node) {
        if (node.id.type === 'Identifier' && builderName.test(node.id.name) && isFunctionExpression(node.init)) {
          context.report({ node, messageId: 'builder' });
        }
      },
    };
  },
};

export default sharedChatLoop;
