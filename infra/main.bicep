// Commit City: Azure Static Web App (site + managed Functions API) and a Storage account for snapshots and rate limits.
targetScope = 'resourceGroup'

@description('Name of the Static Web App.')
param name string = 'github-rewind'

@description('Region for the storage account.')
param location string = resourceGroup().location

@description('Region for the Static Web App (the service is only available in a few regions).')
@allowed(['westeurope', 'eastus2', 'centralus', 'westus2', 'eastasia'])
param staticWebAppLocation string = 'westeurope'

@description('Public site URL, e.g. https://rewind.example.com. Leave empty to use the default azurestaticapps.net hostname.')
param publicBaseUrl string = ''

@description('GitHub App client ID (used for "Sign in with GitHub").')
param githubClientId string

@secure()
@description('GitHub App client secret.')
param githubClientSecret string

@description('GitHub App ID (used to mint installation tokens for anonymous lookups).')
param githubAppId string

@description('Installation ID of the GitHub App on your own account.')
param githubAppInstallationId string

@secure()
@description('GitHub App private key: base64 of the downloaded .pem file.')
param githubAppPrivateKey string

@secure()
@description('Random secret for signing OAuth state and salting IP hashes (openssl rand -base64 32).')
param sessionSecret string

@description('Optional Cloudflare Turnstile site key.')
param turnstileSiteKey string = ''

@secure()
@description('Optional Cloudflare Turnstile secret key.')
param turnstileSecretKey string = ''

var storageName = take('strewind${uniqueString(resourceGroup().id, name)}', 24)

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: storageName
  location: location
  sku: { name: 'Standard_LRS' }
  kind: 'StorageV2'
  properties: {
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
    allowBlobPublicAccess: false
  }
}

resource blobService 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: storage
  name: 'default'
}

resource snapshots 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobService
  name: 'snapshots'
  properties: { publicAccess: 'None' }
}

resource tableService 'Microsoft.Storage/storageAccounts/tableServices@2023-05-01' = {
  parent: storage
  name: 'default'
}

resource rateLimits 'Microsoft.Storage/storageAccounts/tableServices/tables@2023-05-01' = {
  parent: tableService
  name: 'ratelimits'
}

resource site 'Microsoft.Web/staticSites@2023-12-01' = {
  name: name
  location: staticWebAppLocation
  sku: { name: 'Free', tier: 'Free' }
  properties: {
    stagingEnvironmentPolicy: 'Enabled'
    allowConfigFileUpdates: true
  }
}

resource appSettings 'Microsoft.Web/staticSites/config@2023-12-01' = {
  parent: site
  name: 'appsettings'
  properties: {
    PUBLIC_BASE_URL: empty(publicBaseUrl) ? 'https://${site.properties.defaultHostname}' : publicBaseUrl
    GITHUB_CLIENT_ID: githubClientId
    GITHUB_CLIENT_SECRET: githubClientSecret
    GITHUB_APP_ID: githubAppId
    GITHUB_APP_INSTALLATION_ID: githubAppInstallationId
    GITHUB_APP_PRIVATE_KEY: githubAppPrivateKey
    SESSION_SECRET: sessionSecret
    TURNSTILE_SITE_KEY: turnstileSiteKey
    TURNSTILE_SECRET_KEY: turnstileSecretKey
    STORAGE_CONNECTION_STRING: 'DefaultEndpointsProtocol=https;AccountName=${storage.name};AccountKey=${storage.listKeys().keys[0].value};EndpointSuffix=${environment().suffixes.storage}'
  }
  dependsOn: [snapshots, rateLimits]
}

output staticWebAppName string = site.name
output siteUrl string = empty(publicBaseUrl) ? 'https://${site.properties.defaultHostname}' : publicBaseUrl
output storageAccountName string = storage.name
