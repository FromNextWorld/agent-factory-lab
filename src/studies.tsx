import { Badge, Box, Callout, Collapsible, Heading, read, Row, Separator, Stack, Text } from 'orca'
import { second } from './example'
import { decision, evaluate, missing, phase } from './lab'
import {
  byId,
  last,
  proposal,
  signature,
  type Board,
  type Proposal,
  type Revision,
  type Round,
  type Study
} from './model'
import {
  action,
  checked,
  check,
  cut,
  detail,
  form,
  go,
  input,
  primary,
  put,
  saveStudy,
  show,
  stamp,
  value
} from './view'

const fields: [keyof Proposal, string, string, number, number?][] = [
  ['observation', '现实异常', '谁做了什么出乎意料的事？', 320, 2],
  ['claim', '反共识猜想', '谁会因为什么主动做什么？', 160, 2],
  ['probe', '十秒最小探针', '一个镜头或一次选择', 220, 2],
  ['account', '目标账号', '用同一个代称，不填密码', 64],
  ['medium', '载体', '例如短片', 48],
  ['material', '素材', '素材代号与允许范围', 96],
  ['variable', '检验变量', '本轮只检验什么？', 120],
  ['window', '观察窗口', '起点、时长与时区', 80],
  ['metric', '计数口径', '合格行为、排除项和同号历史选取规则', 240, 2],
  ['lift', '最小增量（人）', '比前十条中位数至少多几人？', 9],
  ['criteria', '交付验收', '怎样确认成品可用于本轮？', 320, 2]
]

export function planForm(b?: Board, s?: Study) {
  const retry = read(form) === 'retry'
  const fixed = s && (retry || s.rounds.length > 1)
  let base: Partial<Proposal> = s ? proposal(s) : {}
  if (retry) {
    const sample = b?.demo && s?.id === 'H1' && s.rounds.length === 1
    base = {
      ...base,
      probe: '',
      medium: '',
      material: '',
      variable: '',
      ...(sample ? second : {}),
      account: base.account,
      claim: base.claim
    }
  }
  const controls = fields.map(([key, label, hint, max, rows]) =>
    fixed && (key === 'account' || key === 'claim')
      ? detail(label, base[key]!)
      : input(key, label, hint, base[key], max, rows)
  )
  function save() {
    const plan = Object.fromEntries(fields.map(([key]) => [key, value(key, base[key])])) as Proposal
    return saveStudy(s ? { kind: retry ? 'retry' : 'revise', id: s.id, plan } : { kind: 'study', plan })
  }
  return (
    <Stack gap="md">
      <Heading>{!s ? '提出假说' : retry ? '提出补测' : '修订提案'}</Heading>
      <Text muted size="sm">
        {!s
          ? '先写三行即可存卡。批准前需补齐本轮约定。'
          : retry
            ? '保持核心和账号，换载体、素材和变量。新一轮重新批准。'
            : '保留旧版，新版本需重新批准。'}
      </Text>
      {controls.slice(0, 3)}
      {s ? (
        <Stack gap="md">
          <Heading level={2}>本轮约定</Heading>
          {controls.slice(3)}
        </Stack>
      ) : (
        <Collapsible title="本轮约定（可稍后补齐）">
          <Stack gap="md">{controls.slice(3)}</Stack>
        </Collapsible>
      )}
      {primary(!s ? '保存假说' : retry ? '保存新一轮' : '保存新版本', save)}
    </Stack>
  )
}

function planDetails(p: Revision) {
  return (
    <Stack gap="sm">
      {fields
        .filter(([k]) => p[k])
        .map(([k, label]) => (
          <Box key={k}>{detail(label, p[k])}</Box>
        ))}
      {p.approval && detail('批准记录', `${p.approval.by} · ${stamp(p.approval.at)}`)}
    </Stack>
  )
}

function verdict(r: Round, s: Study) {
  const v = evaluate(r)
  if (v.status === '待核')
    return (
      <Callout tone="warning" title="待核">
        <Text>{v.reason}</Text>
      </Callout>
    )
  const p = last(r.revisions)
  return (
    <Box padding="md" radius="md" background="muted" gap="sm">
      <Row wrap justify="between">
        <Badge tone={v.status === '达标' ? 'success' : 'warning'}>{v.status}</Badge>
        <Text weight="medium">至少 {v.minimum} 人</Text>
      </Row>
      <Heading level={2}>
        {v.current} − {v.median} = {v.delta} 人
      </Heading>
      <Text size="sm">本次人数减同号中位数，预设增量 {p.lift} 人。</Text>
      <Text size="sm">独立外部样本 · {v.current === 0 ? '未观察到' : v.current < 3 ? '个别信号' : '多人信号'}</Text>
      {r === last(s.rounds) && <Text weight="medium">{decision(s)}</Text>}
    </Box>
  )
}

function measurement(r: Round, s: Study) {
  const old = r.evidence
  const p = proposal(s)
  const cells = Array.from({ length: 10 }, (_, i) =>
    input(`n${i}`, `第 ${i + 1} 条`, '人数', old?.baseline[i], 9)
  )
  return (
    <Stack gap="md">
      <Heading>手填观测</Heading>
      {detail(`${p.account} · ${p.window}`, p.metric)}
      <Text size="sm">
        按发布时间从早到晚填本作之前最近十条有效作品的去重人数。缺数留空，确实无人填 0。
      </Text>
      <Box columns={2} gap="sm">
        {cells}
      </Box>
      {input('current', '本次人数', '人数', old?.current, 9)}
      {input('source', '证据来源', '完整导出、窗口与核验记录的指针', old?.source, 320, 2)}
      {check(
        'complete',
        '我已核对同号样本、作品、窗口和来源完整性。已按独立参与者去重，排除内部、受托和自动互动。',
        old?.complete
      )}
      {primary('保存并复算', () =>
        saveStudy({
          kind: 'measure',
          id: s.id,
          evidence: {
            baseline: cells.map((_, i) => value(`n${i}`, old?.baseline[i])),
            current: value('current', old?.current),
            source: value('source', old?.source),
            complete: checked('complete', old?.complete)
          }
        })
      )}
      <Text size="xs" muted>
        可以先存缺数记录。人工核对不等同于平台验证。
      </Text>
    </Stack>
  )
}

function history(s: Study) {
  const i = Number(value('round', String(s.rounds.length - 1)))
  const r = s.rounds[i]
  const rev = Number(value('rev', String(r.revisions.length - 1)))
  const rel = Number(value('rel', String(r.releases.length - 1)))
  const pack = r.releases[rel]
  const past = r.previous ?? []
  const observation = Number(value('observation', String(past.length)))
  const e = observation === past.length ? r.evidence : past[observation]
  return (
    <Stack gap="md">
      <Heading>复查 · {s.id}</Heading>
      <Row wrap>
        {s.rounds.map((_, j) => (
          <Box key={j}>
            {action(`第 ${j + 1} 轮`, () => {
              show('versions')
              put('round', String(j))
            })}
          </Box>
        ))}
      </Row>
      <Heading level={2}>{`T${i + 1} / v${rev + 1} · 提案快照`}</Heading>
      <Row wrap>
        {rev > 0 && action('上一版', () => put('rev', String(rev - 1)))}
        {rev + 1 < r.revisions.length && action('下一版', () => put('rev', String(rev + 1)))}
      </Row>
      {planDetails(r.revisions[rev])}
      {rev === r.revisions.length - 1 && r.job && (
        <Stack gap="md">
          {action(`查看制作单 ${r.job}`, () => go('order', r.job!))}
          {pack && (
            <Stack gap="sm">
              {detail(pack.package, pack.contents)}
              {detail('终审', `${pack.review.by} · ${stamp(pack.review.at)}`)}
              {pack.authorization &&
                detail('登记授权', `${pack.authorization.by} · ${stamp(pack.authorization.at)}`)}
              <Row wrap>
                {rel > 0 && action('上个送审包', () => put('rel', String(rel - 1)))}
                {rel + 1 < r.releases.length && action('下个送审包', () => put('rel', String(rel + 1)))}
              </Row>
            </Stack>
          )}
          {r.receipt && rel === r.releases.length - 1 && (
            <Stack gap="sm">
              {detail(
                `回执 · ${r.receipt.account} · ${r.receipt.package}`,
                `${r.receipt.work} · ${r.receipt.proof}`
              )}
              {e && (
                <Text weight="medium">
                  {observation === past.length ? '当前观测' : '历史观测 · 已修订'} · {stamp(e.at)}
                </Text>
              )}
              {e && detail(e.complete ? '人工标记完整' : '完整性待核', e.source)}
              {e &&
                detail(
                  '同号前十条 / 本次',
                  `${e.baseline.map((v) => v || '缺').join('，')} / ${e.current || '缺'}`
                )}
              {observation === past.length && verdict(r, s)}
              <Row wrap>
                {observation > 0 && action('上次观测', () => put('observation', String(observation - 1)))}
                {observation < past.length &&
                  action('下次观测', () => put('observation', String(observation + 1)))}
              </Row>
            </Stack>
          )}
        </Stack>
      )}
    </Stack>
  )
}

function next(b: Board, s: Study, r: Round) {
  const p = proposal(s)
  const version = signature(s)
  const id = s.id
  const pack = last(r.releases)
  const job = r.job ? byId(b.orders, r.job) : null
  if (!job)
    return (
      <Stack gap="sm">
        {planDetails(p)}
        {missing(p) ? (
          <Text tone="warning">{missing(p)}</Text>
        ) : p.approval ? (
          primary('创建唯一制作单', () => saveStudy({ kind: 'produce', id, version }))
        ) : (
          <Stack gap="sm">
            {input('by', '开测确认人', '填写代称', '', 64)}
            {primary(`批准本版 v${r.revisions.length}`, () =>
              saveStudy({ kind: 'approve', id, version, by: value('by') })
            )}
          </Stack>
        )}
        {action(missing(p) ? '补齐本轮约定' : '修订提案', () => show('revise'))}
      </Stack>
    )

  if (s.archive)
    return (
      <Stack gap="sm">
        {verdict(r, s)}
        {detail('观察与解释', s.archive.finding)}
        {detail('适用边界', s.archive.limits)}
        <Text muted size="xs">
          归档于 {stamp(s.archive.at)}
        </Text>
      </Stack>
    )

  if (!job.final)
    return (
      <Stack gap="sm">
        <Text>
          {job.id} · {job.blocked ? '阻塞' : job.stage} · {job.progress}%
        </Text>
        {primary('进入制作单', () => go('order', job.id))}
        <Text muted>验收并登记交付后，定稿将回到这里等待终审。</Text>
      </Stack>
    )

  if (!pack || read(form) === 'review')
    return (
      <Stack gap="md">
        {detail(`${job.id} · 定稿 ${job.final.version}`, job.final.pointer)}
        {detail('目标账号', p.account)}
        <Text size="sm">
          核对完整作品包。变更封面或文案需新一轮终审及授权，原记录保留。目标账号已锁定。
        </Text>
        {input('contents', '完整作品包说明', '主体、封面、标题、正文和标签的版本或清单指针', '', 500, 4)}
        {input('by', '终审人', '填写代称', '', 64)}
        {primary('记录终审通过', () =>
          saveStudy({ kind: 'review', id, contents: value('contents'), by: value('by') })
        )}
      </Stack>
    )

  if (!r.receipt)
    return (
      <Stack gap="md">
        {detail(`${pack.package} · ${p.account}`, pack.contents)}
        <Text muted>终审人 {pack.review.by} · 仅记录决定，不会实际发布。</Text>
        {!pack.authorization ? (
          <Stack gap="sm">
            {input('by', '授权人', '填写代称', '', 64)}
            {primary('登记本包发布授权', () =>
              saveStudy({ kind: 'authorize', id, package: pack.package, by: value('by') })
            )}
          </Stack>
        ) : (
          <Stack gap="sm">
            <Text>授权人 {pack.authorization.by} · 请核对实际发布回执</Text>
            {input('account', '回执账号', '需与目标账号一致', '', 64)}
            {input('package', '回执作品包', '输入上方完整包编号', '', 120)}
            {input('work', '平台作品标识', '平台及作品编号', '', 120)}
            {input('proof', '回执指针', '发布证明与时间')}
            {primary('登记回执', () =>
              saveStudy({
                kind: 'receipt',
                id,
                account: value('account'),
                package: value('package'),
                work: value('work'),
                proof: value('proof')
              })
            )}
          </Stack>
        )}
        {action('变更作品包并重审', () => show('review'))}
      </Stack>
    )

  const state = decision(s)
  return (
    <Stack gap="md">
      {detail(`${p.account} · ${r.receipt.work}`, r.receipt.package)}
      {verdict(r, s)}
      {r.evidence && detail('同号基线（从早到晚）', r.evidence.baseline.map((v) => v || '缺').join('，'))}
      {state === '待核' ? (
        primary('填写观测', () => show('measure'))
      ) : (
        <Stack gap="sm">
          {primary('归档结论', () => show('archive'))}
          {state === '未达标，可补测' && action('提出补测', () => show('retry'))}
          {action('修正手填观测', () => show('measure'))}
        </Stack>
      )}
    </Stack>
  )
}

export function studyPage(b: Board, s: Study) {
  const r = last(s.rounds)
  const f = read(form)
  if (f === 'revise' || f === 'retry') return planForm(b, s)
  if (f === 'versions') return history(s)
  if (f === 'measure') return measurement(r, s)
  if (f === 'archive')
    return (
      <Stack gap="md">
        <Heading>归档结论 · {s.id}</Heading>
        {verdict(r, s)}
        {input('finding', '观察与解释', '哪些事实支持哪种推测？', '', 320, 3)}
        {input('limits', '适用范围和其他解释', '还有哪些可能？结果只对什么条件有效？', '', 320, 3)}
        <Text tone="warning">归档后全卡只读，结束本核心的补测。</Text>
        {primary('确认归档', () =>
          saveStudy({ kind: 'archive', id: s.id, finding: value('finding'), limits: value('limits') })
        )}
      </Stack>
    )
  return (
    <Stack gap="md">
      <Row wrap justify="between">
        <Heading>{signature(s)}</Heading>
        <Badge tone={s.archive ? 'success' : 'accent'}>{phase(s, b)}</Badge>
      </Row>
      <Text size="xs" muted>
        {b.demo ? '虚构示例' : '手填记录'} · 第 {s.rounds.length} / 3 轮
      </Text>
      {r.job && <Text weight="medium">{cut(proposal(s).claim, 160)}</Text>}
      {next(b, s, r)}
      <Separator />
      <Row wrap>
        {action('复查各轮与版本', () => show('versions'))}
        {r.job && action(`查看 ${r.job}`, () => go('order', r.job!))}
      </Row>
      <Collapsible title="怎么算达标？">
        <Text>
          同账号此前十条有效作品按人数排序，取第 5、6
          个数的平均值。本次减去该值，达到预设增量就停止。手填记录需自行核实，不能证明因果关系。
        </Text>
      </Collapsible>
    </Stack>
  )
}
