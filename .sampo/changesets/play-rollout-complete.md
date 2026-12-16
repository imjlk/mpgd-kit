---
npm/@mpgd/cli: patch (Fixed)
---

`mpgd deploy rollout --action complete` now works when the track already has a `completed` release, which is the normal state under a staged production rollout. It sent that release back together with the newly completed one, so Google Play refused the change with "Only one completed release is allowed." and the rollout stayed at its fraction. `complete` now replaces the previous `completed` release and any older rollout, as `deploy promote` and a submission do, keeps a `draft`, and is refused if the track has a newer release it would replace. The result and `--dry-run` list the replaced releases in `superseded`. `update`, `halt` and `resume` still keep the previous `completed` release.
