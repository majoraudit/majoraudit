## Production release

**Merging this PR deploys to production.**

### What's changing
<!-- List the main changes or PR numbers -->
-

### Risk checks
- [ ] No database migrations, **or** they are listed below and the database is backed up
- [ ] No new or changed environment variables, **or** `/var/lib/backend/env` is already updated
- [ ] `cloud-init.yaml` is unchanged, **or** I have a plan to apply it to the VM
- [ ] `MAJORS_COMMIT` is unchanged, **or** the new data has been checked

**Migrations / variables / infrastructure notes:**

### Before merging
- [ ] `backend-tests` passes
- [ ] A short outage is acceptable now

### After merging
- [ ] `deploy` workflow succeeds
- [ ] `https://api.majoraudit.io/api/auth/login/` redirects to Yale CAS
- [ ] Backend logs show no errors

### Rollback
Revert this release through a new PR into `production`.
Note: reverting code **does not undo database migrations**.
