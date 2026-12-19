import {
  coreServices,
  createBackendPlugin,
} from '@backstage/backend-plugin-api';

export const healthCheckPlugin = createBackendPlugin({
  pluginId: 'healthcheck',
  register(reg) {
    reg.registerInit({
      deps: {
        rootHttpRouter: coreServices.rootHttpRouter,
        rootHealth: coreServices.rootHealth,
      },
      async init({ rootHttpRouter, rootHealth }) {
        rootHttpRouter.use('/healthcheck', async (_, res) => {
          const { status, payload } = await rootHealth.getLiveness();
          const body = JSON.stringify(payload);
          res.statusCode = status;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Content-Length', Buffer.byteLength(body));
          res.end(body);
        });
      },
    });
  },
});
