import { Router } from 'express';
import { getHeartCloudService } from './service.js';

export function heartCloudRoutes(service = getHeartCloudService()) {
  const router = Router();
  router.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
  const handle = fn => async (req, res) => {
    try { res.json(await fn(req)); }
    catch (error) {
      const type = ['cloud_busy', 'connection_confirmation_required'].includes(error.message) ? error.message : 'cloud_request_failed';
      res.status(type === 'cloud_busy' ? 409 : type === 'connection_confirmation_required' ? 400 : 503).json({ error: { type } });
    }
  };
  router.get('/status', handle(() => service.status()));
  router.post('/connect', handle(req => service.connect(req.body?.region, req.body?.remember)));
  router.post('/sync', handle(() => service.sync()));
  router.delete('/connection', handle(() => service.disconnect()));
  return router;
}
