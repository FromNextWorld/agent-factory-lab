import { defineCheck } from 'orca/testing'
import { example } from './example'
import { empty } from './model'
import { factory } from './factory'

const work = empty()
const id = factory(work, {
  kind: 'new',
  brief: {
    goal: '修复竖屏画幅的路线图裁切',
    scope: '仅改构图模板，保留原素材。',
    criteria: '最窄屏能同时看到路牌和终点。',
    prerequisite: ''
  }
})
factory(work, { kind: 'claim', id, owner: '制作人' })
factory(work, { kind: 'progress', id, percent: 65, update: '已调整路线图，等待复查关键帧。' })

export default defineCheck({
  empty: {},
  groups: { persisted: { plugin: { location: { demo: true, page: 'groups', id: '' } } } },
  profile: { persisted: { plugin: { location: { demo: true, page: 'peer', id: 'p1' } } } },
  memberships: { persisted: { plugin: { location: { demo: true, page: 'memberships', id: '' } } } },
  quota: { persisted: { plugin: { location: { demo: true, page: 'quota', id: '' } } } },
  studies: { persisted: { plugin: { location: { demo: true, page: 'studies', id: '' } } } },
  practice: { persisted: { plugin: { location: { demo: true, page: 'home', id: '' } } } },
  active: {
    storage: { 'desk.v1': work },
    persisted: { plugin: { location: { demo: false, page: 'order', id } } }
  },
  evidence: {
    storage: { 'practice.v1': example() },
    persisted: { plugin: { location: { demo: true, page: 'study', id: 'H1' } } }
  },
  delivered: { persisted: { plugin: { location: { demo: true, page: 'order', id: 'W1' } } } }
})
