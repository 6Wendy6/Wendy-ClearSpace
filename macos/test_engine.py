import os,unittest,tempfile,time
from pathlib import Path
from unittest.mock import patch
import engine as e
class Cleanup(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory(dir=Path.cwd()/'.tmp')
        self.addCleanup(tmp.cleanup)
        self.base=h=Path(tmp.name)
        self.now=time.time()+15*86400
        self.active=set()
        for p in [patch.multiple(e,HOME=h,LIB=h/'Library',DATA=h/'records',ROOTS=[h/'projects'],opened=lambda:self.active,busy_rules=set,
                                 disk=lambda:dict(free=100,total=200,method='test'),agent_owned=lambda:True,morning_schedule=lambda:True),
                  patch.object(e.time,'time',lambda:self.now),patch.object(e.time,'sleep',lambda s:None)]:
            p.start();self.addCleanup(p.stop)
        self.c=h/'Library/Caches/go-build/aa'
        self.c.mkdir(parents=True)
        self.f=self.c/('a'*64+'-d')
        self.f.write_text('cache')
    def test_daily(self):
        env=self.c/'.env'
        env.write_text('preserve')
        py=self.base/'Library/Caches/com.apple.python/tmp/a.cpython-39.pyc'
        py.parent.mkdir(parents=True)
        py.write_text('cache')
        log=self.base/'Library/Logs/Claude/debug.log'
        log.parent.mkdir(parents=True)
        log.write_text('log')
        self.assertEqual(e.cleanup(auto=True)['count'],2)
        self.assertTrue(env.exists() and log.exists() and not self.f.exists() and not py.exists())
        self.assertEqual(e.history()[0]['count'],2)
    def test_recent(self):
        self.now=self.f.stat().st_mtime
        self.assertEqual(e.scan()[0],{})
    def test_active(self):
        self.active.add(str(self.f))
        self.assertEqual(e.scan()[0],{})
    def test_changed(self):
        ids=list(e.scan()[0])
        self.assertEqual(len(ids),1)
        self.f.write_text('changed!')
        self.assertRaises(ValueError,e.cleanup,ids)
        self.assertTrue(self.f.exists())
    def test_links(self):
        os.link(self.f,self.c/'hard')
        (self.c/('a'*64+'-a')).symlink_to(self.f)
        self.assertEqual(e.scan()[0],{})
        self.assertRaises(ValueError,e.cleanup,['/'])
    def test_swapped_directory(self):
        st=self.f.stat()
        self.c.rename(self.c.parent/'moved')
        self.c.symlink_to(self.c.parent/'moved')
        self.assertRaises(OSError,e.unlink_checked,self.f,st,'go',self.now)
        self.assertTrue(self.f.exists())
    def test_browser(self):
        folder=self.base/'Library/Caches/Google/Chrome/Default/Cache/Cache_Data'
        folder.mkdir(parents=True)
        f=folder/'a0123456789abcdf_0'
        f.write_text('test')
        (folder/'index').write_text('protected')
        self.assertEqual(len(e.scan()[0]),2)
        self.assertTrue(e.browser_active(folder,{'Google Chrome'}))
        with patch.object(e,'busy_rules',lambda:{'Google Chrome'}):
            self.assertEqual(len(e.scan(True)[0]),1)
        self.assertEqual(e.cleanup(auto=True)['count'],2)
        self.assertFalse(f.exists())
        self.assertTrue((folder/'index').exists())
    def test_project(self):
        repo=self.base/'projects/test'
        repo.mkdir(parents=True)
        self.assertEqual(e.cmd(['git','init','-q',repo]).returncode,0)
        d=repo/'.tmp'
        d.mkdir()
        for name in ('debug.log','test.tmp','test.db','users.csv','secrets.env','test.py','release.zip','test.sql'):
            (d/name).write_text('test')
        self.assertEqual(len(e.scan()[0]),1)
        (repo/'.gitignore').write_text('.tmp/\n')
        ids=[k for k,v in e.scan()[0].items() if v[0]=='temp']
        self.assertEqual(len(ids),1)
        self.assertEqual(e.cleanup(ids)['count'],2)
        self.assertEqual(len(list(d.iterdir())),6)
        self.assertTrue(self.f.exists())
        (d/'debug.log').write_text('tracked')
        self.assertEqual(e.cmd(['git','-C',repo,'add','-f','.tmp/debug.log']).returncode,0)
        self.assertEqual(len(e.scan()[0]),1)

    def repo(self,rel='demo'):
        path=self.base/'projects'/rel
        path.mkdir(parents=True)
        self.assertEqual(e.cmd(['git','init','-q',path]).returncode,0)
        (path/'.gitignore').write_text('.tmp/\n.pytest_cache/\n.build/\nartifacts/\n')
        return path
    def put(self,repo,*names):
        for name in names:
            p=repo/name
            p.parent.mkdir(parents=True,exist_ok=True)
            p.write_text('test')
    def candidates(self,auto=True):
        return {str(p.relative_to(repo)) for k,root,repo,files in e.scan(auto)[0].values() if repo for p,st in files}
    def test_daily_projects(self):
        repo=self.repo()
        daily={'.tmp/test-20261217.log','.tmp/debug.pcm','.tmp/compile.tsbuildinfo',
               '.build/swiftcache/abc/module.swiftmodule','.pytest_cache/v/cache/nodeids','.pytest_cache/v/cache/stepwise'}
        manual={'.tmp/test.tmp','.tmp/trace.pyc','artifacts/release-flow/change/001.log'}
        protected={'.tmp/backup/debug.log','.tmp/debug.env.log','.tmp/test.db.tmp','.tmp/test.lock.tmp',
                   '.tmp/user/trace.log','artifacts/release-flow/change/receipt.json',
                   '.pytest_cache/v/cache/lastfailed','.runtime/backups/test.log','node_modules/debug.log'}
        self.put(repo,*daily,*manual,*protected)
        self.assertEqual(self.candidates(),daily)
        self.assertEqual(self.candidates(False),daily|manual)
        self.assertEqual(e.cleanup(auto=True)['count'],len(daily)+1)
        self.assertTrue(all((repo/p).exists() for p in manual|protected))
        self.assertTrue(all(not (repo/p).exists() for p in daily))
    def test_policies(self):
        parent=self.repo()
        child=self.repo('demo/inner')
        self.put(child,'.tmp/debug.log')
        self.assertTrue(self.candidates())
        key=e.key_for(parent)
        e.set_mode(key,'manual')
        self.assertFalse(self.candidates())
        self.assertTrue(self.candidates(False))
        saved=list(e.scan()[0])
        e.set_mode(key,'protect')
        self.assertEqual(e.set_mode(e.key_for(child),'auto')['mode'],'protect')
        self.assertFalse(self.candidates(False))
        self.assertRaises(ValueError,e.cleanup,saved)
        self.assertTrue((child/'.tmp/debug.log').exists())
        e.set_mode(key,'auto')
        self.assertTrue(self.candidates())
        self.assertRaises(ValueError,e.set_mode,'unknown','manual')
        self.assertRaises(ValueError,e.set_mode,key,'delete')
    def test_project_age_and_activity(self):
        repo=self.repo()
        self.put(repo,'.tmp/debug.log')
        then=self.now
        self.now=(repo/'.tmp/debug.log').stat().st_mtime+9*86400
        self.assertTrue(self.candidates())
        self.assertTrue(self.candidates(False))
        self.now=then
        self.active.add(str(repo/'app.py'))
        self.assertFalse(self.candidates(False))
        self.active.clear()
        for mounts in (None,{repo/'src'},{repo.parent}):
            with patch.object(e,'bind_paths',lambda:mounts):
                self.assertFalse(self.candidates(False))
                self.assertTrue(e.project_report()['projects'][0]['reason'])
        with patch.object(e,'bind_paths',side_effect=[set(),{repo}]):
            self.assertEqual(e.cleanup(auto=True)['skipped'],1)
        self.assertTrue((repo/'.tmp/debug.log').exists())
    def test_nested_git_and_links(self):
        repo=self.repo()
        self.put(repo,'.tmp/test.log','.build/swiftcache/core/file.pcm','.build/swiftcache/core/.git','artifacts/.git',
                 'artifacts/release-flow/change/1.log')
        os.link(repo/'.tmp/test.log',repo/'data')
        (repo/'.tmp/debug.log').symlink_to(repo/'data')
        self.assertFalse(self.candidates(False))
    def test_invalid_policy(self):
        repo=self.repo()
        self.put(repo,'.tmp/debug.log')
        e.set_mode(e.key_for(repo),'protect')
        (e.DATA/'projects.json').write_text('[]')
        self.assertRaises(ValueError,e.cleanup,auto=True)
        self.assertTrue((repo/'.tmp/debug.log').exists() and self.f.exists())
    def test_fresh_scan_is_read_only(self):
        with patch.object(e,'scheduled',lambda:False):
            self.assertTrue(e.status()['first'])
            result=e.preview()
            self.assertEqual(len(result['groups']),1)
            self.assertTrue(self.f.exists())
            self.assertFalse(e.DATA.exists())
            e.finish_intro()
            self.assertFalse(e.status()['first'])
            self.assertFalse(e.status()['enabled'])
            self.assertEqual(e.history(),[])
            self.assertTrue(self.f.exists())
            self.assertRaises(ValueError,e.cleanup,[])
    def test_upgrade_does_not_reset_existing_plan(self):
        with patch.object(e,'scheduled',lambda:True):
            self.assertFalse(e.status()['first'])
            self.assertTrue(e.status()['enabled'])
        self.assertFalse(e.DATA.exists())
    def test_extra_roots_are_manual(self):
        repo=self.repo()
        self.put(repo,'.tmp/debug.log')
        with patch.object(e,'EXTRA_ROOTS',[repo.parent]):
            self.assertFalse(self.candidates())
            self.assertTrue(self.candidates(False))
            e.set_mode(e.key_for(repo),'auto')
            self.assertTrue(self.candidates())
    def test_uncertain_docker_desktop(self):
        with patch.object(e,'busy_rules',lambda:{'desktop'}):
            self.assertIsNone(e.bind_paths())
    def origin(self,p,url):
        self.assertEqual(e.cmd(['git','-C',p,'config','remote.origin.url',url]).returncode,0)
    def test_identity_and_future_clones(self):
        a=self.repo('alpha/source')
        b=self.repo('beta/source')
        other=self.repo('gamma/source')
        self.origin(a,'git@github.com:Org/Team.git')
        self.origin(b,'https://user:secret@github.com/org/TEAM')
        self.origin(other,'https://github.com/Else/Team')
        self.put(b,'.tmp/debug.log')
        rows=e.project_report()['projects']
        self.assertEqual(len(rows),2)
        self.assertEqual(len(rows[0]['members']),2)
        self.assertNotIn('secret',str(rows))
        key=rows[0]['id']
        e.set_mode(key,'protect')
        c=self.repo('next')
        self.origin(c,str(b))
        self.put(c,'.tmp/test.log')
        self.assertEqual(len(e.project_report()['projects'][0]['members']),3)
        self.assertFalse(self.candidates(False))
        self.assertEqual(e.modes(),{key:'protect'})
        e.set_mode(key,'manual')
        self.assertFalse(self.candidates())
        self.assertEqual(len(self.candidates(False)),2)
        e.set_mode(key,'auto')
        self.assertEqual(len(self.candidates()),2)
        self.assertEqual(e.cleanup(auto=True)['count'],3)
    def test_prior_rules_and_nested_protection(self):
        parent=self.repo()
        a=self.repo('demo/a')
        b=self.repo('b')
        self.origin(a,'https://github.com/test/example')
        self.origin(b,str(a))
        self.put(b,'.tmp/test.log')
        e.DATA.mkdir()
        e.write_settings('projects.json',{e.key_for(a):'protect',e.key_for(b):'manual'})
        self.assertFalse(self.candidates(False))
        key=e.project_report()['projects'][0]['id']
        e.set_mode(key,'auto')
        self.assertTrue(self.candidates())
        e.set_mode(e.key_for(parent),'protect')
        self.assertFalse(self.candidates(False))
    def test_custom_root_discovery(self):
        folder=self.base/'workspace'
        folder.mkdir()
        self.assertRaises(ValueError,e.change_root,str(self.base),True)
        self.assertRaises(ValueError,e.change_root,str(self.base/'Library'),True)
        e.change_root(str(folder),True)
        self.assertEqual(e.project_report()['projects'],[])
        p=folder/'new'
        self.assertEqual(e.cmd(['git','init','-q',p]).returncode,0)
        (p/'.gitignore').write_text('.tmp/\n')
        self.put(p,'.tmp/trace.log')
        self.assertEqual(e.project_report()['projects'][0]['mode'],'manual')
        self.assertFalse(self.candidates())
        e.change_root(str(p),True)
        self.assertEqual(len(e.project_report()['projects'][0]['members']),1)
        e.change_root(str(folder),False)
        e.change_root(str(p),False)
        self.assertEqual(e.project_report()['projects'],[])
        self.assertTrue((p/'.tmp/trace.log').is_file())
    def test_local_alias_and_accounting(self):
        a=self.repo('one')
        b=self.repo('other')
        child=self.repo('one/inner')
        e.DATA.mkdir()
        k=e.key_for(a)
        e.write_settings('identities.json',{e.key_for(b):dict(id=k,name='demo')})
        groups,owners=e.catalog(set(),{})
        self.assertIs(owners[a],owners[b])
        self.assertEqual(groups[k]['name'],'demo')
        rows=e.project_sizes(groups,{a:100,b:45,child:20})
        self.assertEqual(sum(row['size'] for row in rows),145)
        self.assertEqual(next(row['size'] for row in rows if row['id']==k),125)
    def test_same_named_copies_not_merged(self):
        a=self.repo('foo/source')
        b=self.repo('bar/source')
        self.assertEqual(len(e.project_report()['projects']),2)
        self.origin(a,str(b))
        self.origin(b,str(a))
        self.put(a,'.tmp/test.log')
        self.assertFalse(self.candidates(False))
        self.assertTrue(all(g['mode']=='protect' for g in e.project_report()['projects']))
    def test_changed_origin_keeps_protection(self):
        a=self.repo()
        self.origin(a,'git@github.com:Org/Alpha.git')
        self.put(a,'.tmp/debug.log')
        e.set_mode(e.project_report()['projects'][0]['id'],'protect')
        self.origin(a,'git@github.com:Org/Beta.git')
        row=e.project_report()['projects'][0]
        self.assertTrue(row['changed'])
        self.assertFalse(self.candidates(False))
        e.set_mode(row['id'],'manual')
        self.assertTrue(self.candidates(False))
        self.assertFalse(self.candidates())
    def test_coach_query_ids_and_manual_cleanup(self):
        repo=self.repo()
        self.put(repo,'.tmp/a-preview.png','.tmp/b-preview.png','.tmp/交付.png','.tmp/表格.xlsx')
        report=e.output_report()
        self.assertTrue(report['at'])
        rows={x['name']:x for x in report['items']}
        self.assertEqual({n for n,r in rows.items() if r['ready']},{'a-preview.png','b-preview.png'})
        self.assertRaises(ValueError,e.cleanup,[rows['交付.png']['id']])
        self.assertEqual(e.cleanup([rows['a-preview.png']['id']])['count'],1)
        self.assertEqual({p.name for p in (repo/'.tmp').iterdir()},{'b-preview.png','交付.png','表格.xlsx'})

    def test_coach_access_invalidates_review(self):
        repo=self.repo()
        self.put(repo,'.tmp/a-preview.png','.tmp/b-preview.png')
        ids=[x['id'] for x in e.output_report()['items'] if x['ready']]
        self.assertEqual(len(ids),2)
        p=repo/'.tmp/a-preview.png'
        os.utime(p,(self.now,p.stat().st_mtime))
        self.assertRaises(ValueError,e.cleanup,ids)
        self.assertTrue(p.exists() and (repo/'.tmp/b-preview.png').exists())

    def test_outputs_boundary_and_keep(self):
        self.active.add(str(self.f))  # Isolate image assertions from the now-due Go fixture.
        repo=self.repo()
        self.put(repo,'.tmp/task/wide-preview.png','.tmp/one-off/临时表.xlsx','.tmp/临时导出-标签.csv')
        e.output_preference('schedule','on')
        first=repo/'.tmp/task/wide-preview.png'
        st=first.stat()
        self.now=max(st.st_mtime,st.st_ctime,st.st_atime)+7*86400
        self.assertFalse(self.candidates())
        self.now+=1
        self.assertEqual(len(self.candidates()),3)
        row=next(r for r in e.output_report()['items'] if r['name']==first.name)
        e.output_preference(row['id'],'keep')
        self.assertFalse(any('wide-preview' in f for f in self.candidates(False)))
        self.assertEqual(e.cleanup(auto=True)['count'],2)
        self.assertTrue(first.exists())
        self.assertFalse((repo/'.tmp/one-off/临时表.xlsx').exists())
    def test_daily_image_boundary_and_cleanup(self):
        self.active.add(str(self.f))  # Isolate image assertions from the now-due Go fixture.
        repo=self.repo()
        daily='.tmp/task/项目日报_1216_归还预览.png'
        others=['.tmp/日报.xlsx','.tmp/one-off/临时表.xlsx','.tmp/wide-preview.png',
                '.tmp/普通照片.jpg','.tmp/日报/照片.png','.tmp/验收日报.png',
                '.tmp/回执/归还日报.png','.tmp/订单日报_2026-12-17.png','.tmp/日报汇总与菜单.jpg']
        self.put(repo,daily,*others)
        st=(repo/daily).stat()
        self.now=max(st.st_mtime,st.st_atime,st.st_ctime)+3*e.DAY
        self.assertFalse(self.candidates(False))
        self.now+=1
        self.assertFalse(self.candidates())
        self.assertEqual(self.candidates(False),{daily})
        e.output_preference('schedule','on')
        self.assertEqual(self.candidates(),{daily})
        groups=e.preview(True)['groups']
        self.assertEqual([(g['key'],g['days']) for g in groups],[('daily_image',3)])
        self.assertEqual(e.cleanup(auto=True)['count'],1)
        self.assertFalse((repo/daily).exists())
        self.assertTrue(all((repo/name).exists() for name in others))

    def test_daily_image_names_and_manual_keep(self):
        self.active.add(str(self.f))  # Isolate image assertions from the now-due Go fixture.
        repo=self.repo()
        names=['归还日报.png','项目日报_2026-12-17.JPG','项目日报_20261217_四卡合并预览.webp',
               'daily-report-20261217.jpeg','日报预览.png']
        self.put(repo,*('.tmp/'+n for n in names))
        self.now=(repo/'.tmp'/names[-1]).stat().st_ctime+4*e.DAY
        e.output_preference('schedule','on')
        self.assertEqual(self.candidates(),{'.tmp/'+n for n in names})
        rows=e.output_report()['items']
        self.assertTrue(all(r['days']==3 and r['automatic'] for r in rows))
        e.output_preference(rows[0]['id'],'keep')
        self.assertEqual(len(self.candidates()),len(names)-1)
        with patch.object(e,'bind_paths',side_effect=[set(),{repo}]):
            self.assertEqual(e.cleanup(auto=True)['count'],0)
        self.assertTrue(all((repo/'.tmp'/n).exists() for n in names))
        self.assertRaises(ValueError,e.cleanup,[rows[0]['id']])

    def test_daily_image_recent_access_and_active(self):
        repo=self.repo()
        self.put(repo,'.tmp/项目日报_2026-12-17.png')
        p=repo/'.tmp/项目日报_2026-12-17.png'
        e.output_preference('schedule','on')
        self.active.add(str(p))
        self.assertFalse(self.candidates())
        self.active.clear()
        row=e.output_report()['items'][0]
        os.utime(p,(self.now-e.DAY,p.stat().st_mtime))
        self.assertFalse(self.candidates())
        self.assertRaises(ValueError,e.cleanup,[row['id']])
        self.assertTrue(p.exists())

    def test_output_review_and_stale(self):
        repo=self.repo()
        self.put(repo,'.tmp/订单核对表.xlsx','.tmp/通知.docx','.tmp/验收预览.png','.tmp/审批表.xlsx',
                 '.tmp/one-off/backup.xlsx','.tmp/evidence-preview.png','.tmp/one-off/secret.txt')
        self.assertFalse(self.candidates(False))
        rows={r['name']:r for r in e.output_report()['items']}
        self.assertEqual(rows['通知.docx']['kind'],'review')
        self.assertRaises(ValueError,e.output_preference,rows['审批表.xlsx']['id'],'once')
        row=rows['订单核对表.xlsx']
        e.output_preference(row['id'],'once')
        self.assertFalse(self.candidates())
        e.output_preference('schedule','on')
        self.assertEqual(self.candidates(),{'.tmp/订单核对表.xlsx'})
        (repo/'.tmp/订单核对表.xlsx').write_text('a different version')
        self.assertFalse(self.candidates())
        self.assertRaises(ValueError,e.cleanup,[row['id']])
        self.assertRaises(ValueError,e.output_preference,row['id'],'once')
    def test_output_active_and_recent_access(self):
        repo=self.repo()
        self.put(repo,'.tmp/preview.png')
        p=repo/'.tmp/preview.png'
        e.output_preference('schedule','on')
        self.active.add(str(p))
        self.assertFalse(self.candidates())
        self.active.clear()
        self.assertTrue(self.candidates())
        with patch.object(e,'bind_paths',side_effect=[set(),{repo}]):
            self.assertEqual(e.cleanup(auto=True)['skipped'],1)
        self.assertTrue(p.exists())
        os.utime(p,(self.now-86400,p.stat().st_mtime))
        self.assertFalse(self.candidates())
    def test_output_untrusted(self):
        repo=self.repo()
        self.put(repo,'outputs/preview.jpg','.tmp/one-off/a.xlsx','.tmp/other/.git','.tmp/other/preview.png')
        os.link(repo/'.tmp/one-off/a.xlsx',repo/'copy')
        (repo/'.tmp/preview.png').symlink_to(repo/'copy')
        e.output_preference('schedule','on')
        self.assertFalse(self.candidates(False))
        (repo/'.gitignore').write_text('outputs/\n.tmp/\n')
        self.assertEqual(self.candidates(),{'outputs/preview.jpg'})
        self.assertEqual(e.cmd(['git','-C',repo,'add','-f','outputs/preview.jpg']).returncode,0)
        self.assertFalse(self.candidates(False))
    def test_browse_only_files_cannot_be_marked_or_deleted(self):
        repo=self.repo()
        self.put(repo,'.tmp/one-off/调试结果.json','.tmp/one-off/说明.md',
                 '.tmp/one-off/access.private.json','.tmp/one-off/secret.json')
        e.output_preference('schedule','on')
        rows=e.output_report()['items']
        self.assertEqual({x['name'] for x in rows},{'调试结果.json','说明.md'})
        for row in rows:
            self.assertTrue(row['kind']=='protected' and not row['ready'])
            self.assertRaises(ValueError,e.output_preference,row['id'],'once')
        self.assertFalse(self.candidates(False))
        self.assertFalse(self.candidates())
    def test_output_browser_identity(self):
        a=self.repo('first/source')
        b=self.repo('second/source')
        c=self.repo('unrelated/source')
        self.origin(a,'git@github.com:Org/Team.git')
        self.origin(b,'https://github.com/Org/Team')
        self.origin(c,'https://github.com/Other/Team')
        for repo in (a,b,c):self.put(repo,'.tmp/子目录/预览.png')
        rows={r['root']:r for r in e.output_report()['items']}
        first,second,other=[rows[str(p/'.tmp')] for p in (a,b,c)]
        self.assertEqual(first['projectID'],second['projectID'])
        self.assertNotEqual(first['projectID'],other['projectID'])
        path=Path(first['path'])
        self.assertEqual(first['fingerprint'],':'.join(map(str,e.ident(path.stat())[:-1])))
        path.write_text('replaced')
        new=next(x for x in e.output_report()['items'] if x['path']==first['path'])
        self.assertNotEqual(first['fingerprint'],new['fingerprint'])

    def test_output_calendar_and_nested_paths(self):
        repo=self.repo()
        (repo/'.gitignore').write_text('outputs/\noutput/\n')
        imgs={'outputs/thread/业务员日报_修正版/01_个人前14位.png','output/台账全览_20261217.JPG',
              'outputs/a/b/c/d/e/f/全览.webp','outputs/keep.gif'}
        protected={'outputs/验收.png','outputs/素材.png','outputs/原图.png','output/logos/ems.png','output/fav-icon/logo.png',
                   'output/deployment/sales.png','outputs/台账.xlsx','output/合同.jpg','output/logo.png'}
        self.put(repo,*imgs,*protected)
        e.output_preference('schedule','on')
        rows={r['name']:r for r in e.output_report()['items']}
        e.output_preference(rows['keep.gif']['id'],'keep')
        imgs.remove('outputs/keep.gif')
        p=repo/'output/台账全览_20261217.JPG'
        now=p.stat().st_mtime
        self.now=now
        self.assertFalse(self.candidates())
        midnight=(e.dt.datetime.fromtimestamp(now)+e.dt.timedelta(days=1)).replace(hour=0,minute=0,second=0,microsecond=0).timestamp()
        self.now=midnight+8*3600
        self.assertFalse(self.candidates())
        self.assertFalse(self.candidates(False))
        self.now=(e.dt.datetime.fromtimestamp(midnight)+e.dt.timedelta(days=1)).timestamp()
        os.utime(p,(self.now+123,now))
        self.assertEqual(self.candidates(),imgs)
        self.active.add(str(p))
        self.assertFalse(self.candidates())
        self.active.clear()
        os.utime(p,(now,midnight))
        self.assertEqual(self.candidates(),imgs-{'output/台账全览_20261217.JPG'})
        e.output_preference('schedule','off')
        self.assertFalse(self.candidates())
        e.output_preference('schedule','on')
        e.cleanup(auto=True)
        self.assertTrue(all((repo/f).exists() for f in protected|{'outputs/keep.gif'}))
        self.assertTrue(p.exists())
    def test_project_preview_opt_in(self):
        repo=self.repo()
        (repo/'.gitignore').write_text('outputs/\n')
        task='outputs/00000000-1234-1234-1234-000000000000/'
        targets={'部门管理_验收.png','统计_图表验收_1218.png','归还_原图微调版.png','部门映射_验收全表.png'}
        keep={'上线部门_验收.png','报告_图表验收_1218.png','部门审批_验收.png','照片原图.png','部门_验收.csv','图标_图表验收_1218.png'}
        self.put(repo,*(task+f for f in targets|keep),'outputs/部门管理_验收.png')
        e.output_preference('schedule','on')
        self.assertFalse(self.candidates(False))
        project=e.output_report()['uiProjects'][0]['id']
        self.assertRaises(ValueError,e.output_preference,'0'*64,'ui-on')
        e.output_preference(project,'ui-on')
        self.assertEqual(self.candidates(),{task+f for f in targets})
        row=next(x for x in e.output_report()['items'] if x['automatic'])
        self.assertTrue(row['expires'])
        e.output_preference(row['id'],'keep')
        e.output_preference(project,'ui-off')
        self.assertFalse(self.candidates())
        e.output_preference(project,'ui-on')
        e.cleanup(auto=True)
        self.assertTrue(Path(row['path']).exists())
        self.assertTrue(all((repo/task/f).exists() for f in keep))
        self.assertEqual(sum((repo/task/f).exists() for f in targets),1)
    def test_installer_archive_validation(self):
        chrome=self.base/'Chrome.app'
        jarvis=self.base/'Jarvis.app'
        current=chrome/'Contents/Frameworks/Google Chrome Framework.framework/Versions'
        version='120.0.3.2'
        self.put(current,version+'/Google Chrome Framework')
        (current/'Current').symlink_to(version)
        token='a'*64
        cache=e.chrome_downloads()
        self.put(cache,token)
        (cache/'metadata.json').write_text(e.json.dumps({'hashes':{token:{'appid':'com.google.chrome'}}}))
        (chrome/'Contents/Info.plist').write_bytes(e.plistlib.dumps(dict(CFBundleIdentifier='com.google.Chrome',CFBundleShortVersionString=version)))
        (jarvis/'Contents').mkdir(parents=True)
        (jarvis/'Contents/Info.plist').write_bytes(e.plistlib.dumps(dict(CFBundleIdentifier='cn.meimengai.jianghujarvis',CFBundleVersion='7')))
        self.put(e.jarvis_downloads(),'JarvisMac-6.zip','JarvisMac-8.zip')
        self.put(e.jarvis_downloads().parent,'Installation/JarvisMac-6.zip')
        with patch.multiple(e,CHROME_APP=chrome,JARVIS_APP=jarvis):
            self.assertFalse(e.installed_chrome_download(cache/token))
            (cache.parent/'updater.log').write_text(version+' '+token)
            self.assertTrue(e.installed_chrome_download(cache/token))
            (cache.parent/'updater.log').write_text('other')
            e.cleanup(auto=True)
        self.assertTrue((cache/token).exists())
        self.assertTrue((e.jarvis_downloads()/'JarvisMac-8.zip').exists())
        self.assertFalse((e.jarvis_downloads()/'JarvisMac-6.zip').exists())
        self.assertTrue((e.jarvis_downloads().parent/'Installation/JarvisMac-6.zip').exists())
    def test_morning_caches(self):
        valid={'Caches/pnpm/v11/metadata-full/registry.npmjs.org/@types/node.jsonl',
               'Logs/com.openai.codex/2026/12/17/codex-desktop-123.log','Logs/Claude/ssh.log',
               'Application Support/Google/GoogleUpdater/updater.log.old'}
        keep={'Caches/pnpm/lockfile-verified.jsonl','Logs/Claude/current.log',
              'Caches/pnpm/v11/metadata/other/index.jsonl','Application Support/Google/GoogleUpdater/updater.log',
              'Application Support/Google/GoogleUpdater/crx_cache/'+'a'*64}
        self.put(e.LIB,*valid,*keep)
        with patch.object(e,'morning_schedule',lambda:False):
            self.assertEqual(e.cleanup(auto=True)['status'],'已关闭')
        self.active.add(str(e.LIB/'Logs/Claude/ssh.log'))
        with patch.object(e,'busy_rules',lambda:{'pnpm','updaterlog'}):
            self.assertEqual(e.cleanup(auto=True)['count'],2)
        self.active.clear()
        self.assertEqual(e.cleanup(auto=True)['count'],3)
        self.assertTrue(all((e.LIB/f).exists() for f in keep))
        self.assertTrue(all(not (e.LIB/f).exists() for f in valid))
    def test_output_workspace(self):
        top=self.base/'Documents/ChatGPT'
        project=top/'项目'
        repo=project/'source'
        repo.mkdir(parents=True)
        self.assertEqual(e.cmd(['git','init','-q',repo]).returncode,0)
        self.put(project,'outputs/thread/日报预览.png','outputs/thread/账单.xlsx','outputs/thread/回执.docx')
        self.put(top,'另一个/outputs/preview.png')
        e.output_preference('schedule','on')
        # The fixture lives inside DiskCare's own Git checkout. Simulate a standalone home.
        self.assertTrue(e.workspace_has_git(repo))
        with patch.object(e,'ROOTS',[top]),patch.object(e,'workspace_has_git',lambda p:False):
            rows={r['name']:r for r in e.output_report()['items']}
            self.assertTrue(rows['日报预览.png']['automatic'])
            self.assertEqual(rows['preview.png']['kind'],'protected')
            self.assertEqual(rows['账单.xlsx']['kind'],'review')
            e.set_mode(e.key_for(repo),'manual')
            self.assertFalse(any(v[0] in e.OUTPUT_RULES for v in e.scan(True)[0].values()))
            e.set_mode(e.key_for(repo),'protect')
            self.assertFalse(any(v[0] in e.OUTPUT_RULES for v in e.scan()[0].values()))
            e.set_mode(e.key_for(repo),'auto')
            e.cleanup(auto=True)
            self.assertFalse((project/'outputs/thread/日报预览.png').exists())
            self.assertTrue((project/'outputs/thread/账单.xlsx').exists())
            self.assertTrue((top/'另一个/outputs/preview.png').exists())
if __name__=='__main__':unittest.main()
