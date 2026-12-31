// SPDX-License-Identifier: GPL-2.0-only
/* Minimal source-layout fixture, not a replacement for the kernel sources. */
static ssize_t sel_write_context(struct file *file, char *buf, size_t size)
{
	return size;
}

#ifdef CONFIG_KSU_SUSFS
extern int susfs_security_context_to_sid(struct selinux_state *state,
			    const char *scontext, u32 scontext_len, u32 *sid,
			    gfp_t gfp);
static ssize_t susfs_sel_write_context(struct file *file, char *buf, size_t size)
{
	struct selinux_state *state = &selinux_state;
	u32 sid;
	ssize_t length;

	length = avc_has_perm(&selinux_state,
			      current_sid(), SECINITSID_SECURITY,
			      SECCLASS_SECURITY, SECURITY__CHECK_CONTEXT, NULL);
	if (length)
		goto out;

	length = susfs_security_context_to_sid(state, buf, size, &sid, GFP_KERNEL);
	if (length)
		goto out;
	length = size;
out:
	return length;
}

static ssize_t handle_sel_write_context(struct file *file, char *buf, size_t size)
{
	if (likely(current_uid().val >= 10000 && ksu_selinux_hide_running))
		return susfs_sel_write_context(file, buf, size);
	return sel_write_context(file, buf, size);
}
#endif
