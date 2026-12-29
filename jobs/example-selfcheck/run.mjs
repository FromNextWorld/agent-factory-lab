// Example scheduled job (0 tokens): checks that all registered job definitions load cleanly.
export default async function ({ root, loadJobs }) {
  const loader = loadJobs || (await import('../../packages/daemon/jobs.mjs')).loadJobs
  const { jobs, errors } = loader(root)
  if (errors.length) throw Error(errors.length + ' 个任务定义有误：' + errors.map(e => e.id).join('、'))
  return '已登记 ' + jobs.length + ' 个任务，启用 ' + jobs.filter(j => j.enabled).length + ' 个'
}
