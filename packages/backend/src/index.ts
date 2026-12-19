import { createBackend } from '@backstage/backend-defaults';
import { DefaultRootLoggerService } from '@backstage/backend-defaults/rootLogger';
import {
  CommonJSModuleLoader,
  dynamicPluginsFeatureLoader,
} from '@backstage/backend-dynamic-feature-service';
import type { LoggerService } from '@backstage/backend-plugin-api';

import path from 'node:path';

import { getDefaultServiceFactories } from './defaultServiceFactories';
import {
  dynamicFeaturesResolver,
  healthCheckPlugin,
  pluginIDProviderService,
  rbacDynamicPluginsProvider,
} from './modules';
import { userSettingsBackend } from './modules/userSettings';

// Create a logger to cover logging static initialization tasks
const staticLogger = DefaultRootLoggerService.create({
  meta: { service: 'developer-hub-init' },
});
staticLogger.info('Starting Developer Hub backend');

class RhdhModuleLoader extends CommonJSModuleLoader {
  constructor(logger: LoggerService) {
    super({
      logger,
      // Customize dynamic plugin packager resolution to support the case
      // of dynamic plugin wrapper packages.
      customResolveDynamicPackage(
        logger,
        searchedPackageName,
        scannedPluginManifests,
      ) {
        for (const [realPath, pkg] of scannedPluginManifests.entries()) {
          // A dynamic plugin wrapper package has a direct dependency to the
          // wrapped package.
          if (
            Object.keys(pkg.dependencies ?? {}).includes(searchedPackageName)
          ) {
            const searchPath = path.resolve(realPath, 'node_modules');
            try {
              const resolvedPath = require.resolve(
                `${searchedPackageName}/package.json`,
                {
                  paths: [searchPath],
                },
              );
              logger.info(
                `Resolved '${searchedPackageName}' at ${resolvedPath}`,
              );
              return resolvedPath;
            } catch (e) {
              logger.error(
                `Error when resolving '${searchedPackageName}' with search path: '[${searchPath}]'`,
                e instanceof Error ? e : undefined,
              );
            }
          }
        }
        return undefined;
      },
    });
  }
}

const backend = createBackend();

const defaultServiceFactories = getDefaultServiceFactories({
  logger: staticLogger,
});
defaultServiceFactories.forEach(serviceFactory => {
  backend.add(serviceFactory);
});

// The local Backstage branch adds this option; the published dependency
// used by the normal RHDH build does not expose it yet.
const dynamicPluginsLoaderOptions = {
  moduleLoaderClass: RhdhModuleLoader,
} as unknown as Parameters<typeof dynamicPluginsFeatureLoader>[0];
backend.add(dynamicPluginsFeatureLoader(dynamicPluginsLoaderOptions));

backend.add(dynamicFeaturesResolver);
backend.add(healthCheckPlugin);

backend.add(import('@backstage/plugin-app-backend'));
backend.add(
  import('@backstage/plugin-catalog-backend-module-scaffolder-entity-model'),
);

// See https://backstage.io/docs/features/software-catalog/configuration#subscribing-to-catalog-errors
backend.add(import('@backstage/plugin-catalog-backend-module-logs'));

backend.add(import('@backstage/plugin-catalog-backend'));

// TODO: Probably we should now provide this as a dynamic plugin
backend.add(import('@backstage/plugin-catalog-backend-module-openapi'));

backend.add(import('@backstage/plugin-proxy-backend'));

// TODO: Check in the Scaffolder new backend plugin why the identity is not passed and the default is built instead.
backend.add(import('@backstage/plugin-scaffolder-backend'));

// search engine
// See https://backstage.io/docs/features/search/search-engines
backend.add(import('@backstage/plugin-search-backend-module-pg'));

// search collators
backend.add(import('@backstage/plugin-search-backend'));
backend.add(import('@backstage/plugin-search-backend-module-catalog'));

// TODO: We should test it more deeply. The structure is not exactly the same as the old backend implementation
backend.add(import('@backstage/plugin-events-backend'));

backend.add(import('@backstage/plugin-permission-backend'));
backend.add(import('@backstage-community/plugin-rbac-backend'));
backend.add(
  import('@backstage-community/plugin-scaffolder-backend-module-annotator'),
);
backend.add(pluginIDProviderService);
backend.add(rbacDynamicPluginsProvider);

backend.add(import('@backstage/plugin-auth-backend'));
backend.add(import('./modules/authOwnershipModule'));
if (process.env.ENABLE_AUTH_PROVIDER_MODULE_OVERRIDE !== undefined) {
  staticLogger.warn(
    'ENABLE_AUTH_PROVIDER_MODULE_OVERRIDE is deprecated and ignored. Install all auth providers as dynamic plugins instead.',
  );
}

backend.add(import('@internal/plugin-dynamic-plugins-info-backend'));
backend.add(import('@internal/plugin-translations-backend'));
backend.add(import('@internal/plugin-licensed-users-info-backend'));

backend.add(userSettingsBackend);

backend.start();
