// Projects with manual setup are listed separately from signed installable builds.
export const manualProjects = [
  {
    id: 'wanted-dead-or-a-wild',
    name: 'Wanted Dead or a Wild',
    devices: ['waveshare175c'],
    description: 'Offline slot simulator for the round Waveshare. Manual setup required.',
    url: 'https://github.com/xberenguer/wanted-dead-or-a-wild'
  }
];

export function projectRepository(release, project) {
  for (const source of [release.source, project?.url]) {
    try {
      const url = new URL(source);
      const parts = url.pathname.split('/').filter(Boolean);
      if (url.protocol === 'https:' && url.hostname === 'github.com' &&
          parts.length >= 2 && parts.slice(0, 2).every(part => /^[a-zA-Z0-9_.-]+$/.test(part))) {
        return url.origin + '/' + parts.slice(0, 2).join('/');
      }
    } catch {}
  }
  return null;
}
