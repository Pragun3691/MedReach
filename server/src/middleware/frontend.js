import { fileURLToPath } from 'node:url'
import express from 'express'

const frontendDirectory = fileURLToPath(new URL('../../../client/dist/', import.meta.url))

// Keep these page routes aligned with client/src/App.jsx. Asset paths never match.
const pageRoutes = [
  /^\/$/,
  /^\/(?:doctors|login|register|forgot-password|reset-password|verify-email|appointments|notifications|profile|medicines)\/?$/i,
  /^\/medicines\/[1-9]\d{0,18}\/?$/,
  /^\/(?:cart|checkout|orders)\/?$/,
  /^\/orders\/[1-9]\d{0,18}\/?$/,
  /^\/google\/onboarding\/?$/i,
  /^\/doctor\/google\/onboarding\/?$/i,
  /^\/(?:doctors|appointments)\/[^/.\\]+\/?$/i,
  /^\/doctor\/(?:appointments|availability|verification|profile)\/?$/i,
  /^\/admin\/(?:doctor-verifications|refunds)\/?$/i,
  /^\/admin\/medicines\/?$/,
  /^\/admin\/medicine-orders\/?$/,
  /^\/admin\/medicine-orders\/[1-9]\d{0,18}\/?$/,
  /^\/health-hub(?:\/[^/.\\]+)?\/?$/i,
  /^\/doctor\/articles(?:\/new|\/[^/.\\]+)?\/?$/i,
  /^\/admin\/articles\/?$/i,
]

export function createFrontendRouter(directory = frontendDirectory) {
  const router = express.Router()
  router.use(express.static(directory, { dotfiles: 'ignore', index: false, redirect: false }))

  // Middleware avoids the wildcard route syntax differences between Express versions.
  router.use((request, response, next) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return next()
    if (!request.get('Accept')?.includes('text/html') || !request.accepts('html')) return next()
    if (request.get('Sec-Fetch-Mode') && request.get('Sec-Fetch-Mode') !== 'navigate') return next()
    if (request.get('Sec-Fetch-Dest') && !['document', 'iframe'].includes(request.get('Sec-Fetch-Dest'))) return next()

    let pathname
    try {
      pathname = decodeURIComponent(request.path)
    } catch {
      return next()
    }
    if (!pageRoutes.some(route => route.test(pathname))) return next()

    response.sendFile('index.html', { root: directory, dotfiles: 'deny' }, error => {
      if (error?.status === 404) return next()
      if (error) next(error)
    })
  })

  return router
}
