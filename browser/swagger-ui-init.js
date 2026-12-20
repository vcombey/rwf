// The bundled Swagger UI distribution is a classic UMD script.
export const SwaggerUIBundle = window.SwaggerUIBundle ?? await new Promise((resolve, reject) => {
  const script = document.createElement('script');
  script.src = new URL('./swagger-ui-bundle.js', import.meta.url).href;
  script.onload = () => resolve(window.SwaggerUIBundle);
  script.onerror = () => reject(new Error('Could not load Swagger UI'));
  document.head.append(script);
});

export function mountSwagger(swaggerRoot) {
  if (!swaggerRoot.isConnected || swaggerRoot.childElementCount) return;

  SwaggerUIBundle({
    domNode: swaggerRoot,
    spec: JSON.parse(swaggerRoot.dataset.openapi),
    supportedSubmitMethods: swaggerRoot.dataset.submitMethods.toLowerCase().split(/\s+/).filter(Boolean),
    validatorUrl: null,
  });
}
