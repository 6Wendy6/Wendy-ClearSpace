"""Local metadata and protection tests, including a replacement between query and review."""
import datetime as dt
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import agent
import engine as e
from test_investigate import point,GB,BASE

class Agent(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory(dir=Path.cwd()/'.tmp')
        self.addCleanup(tmp.cleanup)
        h=self.home=Path(tmp.name)
        opts=patch.multiple(e,HOME=h,LIB=h/'Library',DATA=h/'records',ROOTS=[h/'Desktop'],
                            opened=set,bind_paths=set,busy_rules=set)
        opts.start();self.addCleanup(opts.stop)
        self.repo=p=h/'Desktop/Demo'
        p.mkdir(parents=True)
        self.assertEqual(e.cmd(['git','init','-q',p]).returncode,0)
        (p/'.gitignore').write_text('outputs/\n')
        self.folder=p/'outputs'
        self.folder.mkdir()
        self.image=self.folder/'中文 #&% 1.png'
        self.image.write_text('fixture')
        (self.folder/'审批.pdf').write_text('retain')
        (self.folder/'backup.png').write_text('retain')
        (self.folder/'shortcut.png').symlink_to(self.image)
    def test_manual(self):
        r=e.output_report()
        self.assertEqual((dt.date.fromisoformat(r['previousWeek'][1])-dt.date.fromisoformat(r['previousWeek'][0])).days,7)
        self.assertEqual(dt.date.fromisoformat(r['previousWeek'][0]).weekday(),0)
        row=next(x for x in r['items'] if x['name']==self.image.name)
        self.assertFalse(row['ready'])
        self.assertEqual(e.verify_output(row['manualID'])['path'],str(self.image))
        for x in r['items']:
            if x!=row:self.assertRaises(ValueError,e.verify_output,x['manualID'])
        with patch.object(e,'modes',lambda:{row['projectID']:'protect'}):
            self.assertRaises(ValueError,e.verify_output,row['manualID'])
        with patch.object(e,'opened',lambda:{str(self.image)}):
            self.assertRaises(ValueError,e.verify_output,row['manualID'])
        self.image.rename(self.folder/'old.png')
        self.image.write_text('fixture')
        self.assertRaises(ValueError,e.verify_output,row['manualID'])
        self.assertTrue(self.image.exists())
    def test_find(self):
        (self.repo/'copy 中文 #&% 1.png').write_text('copy')
        result=agent.run(e,['find','中文 #&% 1.png'])
        self.assertEqual([i['name'] for i in result['items']],[self.image.name,'copy 中文 #&% 1.png'])
        self.assertTrue(result['items'][1]['manualBlock'])
        self.assertEqual(len(agent.search(e,'.png')['items']),3)
        self.assertNotIn('fixture',str(result))
        with patch.object(e.os,'access',return_value=False):
            a=agent.search(e,'中文')
            self.assertTrue(a['warnings'])
            self.assertFalse(a['items'])
    def test_projects(self):
        for folder in ('node_modules','dist','source'):
            (self.repo/folder).mkdir()
            (self.repo/folder/'a').write_text('sample')
        x=agent.projects(e,True)['projects'][0]
        result=agent.breakdown(e,x['id'])
        self.assertTrue({'依赖','构建','项目输出','源码、资料及其他'}<=set(dict(result['parts'])))
        self.assertEqual(result['size'],sum(v for _,v in result['parts']))
        with patch.object(e,'measure',return_value=None):
            self.assertTrue(agent.projects(e,True)['projects'][0]['partial'])
    def test_recent(self):
        entries=[]
        for i in range(4):
            a=BASE+dt.timedelta(days=i)
            first=point(a,100)
            last=point(a+dt.timedelta(hours=6),96)
            last['sizes']['project|~/Desktop/Demo']+=(i+1)*GB
            entries.extend([first,last])
        with patch.object(e,'disk',lambda:{k:last[k] for k in ('free','total','method','at')}), \
             patch.object(e,'read_settings',lambda key,val:dict(points=entries) if key=='reports.json' else val):
            row=agent.growth(e,'today')['ranked'][0]
            self.assertEqual((row['change'],row['median']),(4*GB,2*GB))
            entries[:6]=[]
            self.assertIsNone(agent.growth(e,'today')['ranked'][0]['median'])
    def test_trash_history(self):
        import reports
        entry=dict(path=str(self.image),type='图片',size=1024)
        row=e.record_trash(entry)
        self.assertEqual(agent.receipt(e)['receipt'],row)
        self.assertEqual(row['action'],'trash')
        self.assertIsNone(row['delta'])
        e.record_trash(entry)
        report=reports.day_report(dt.date.today(),[],e.history(),None,e.stamp())
        self.assertFalse(report['legacy'])
        self.assertEqual(report['graph'],[])
        self.assertTrue(all(x['trash'] for x in report['events']))
        self.assertTrue(self.image.exists())
    def test_old(self):
        with patch.object(e,'history',lambda:[dict(at='then',count=1,before=1,after=3,delta=2)]):
            self.assertIsNone(agent.receipt(e)['receipt']['processed'])
    def test_incompatible(self):
        with patch.object(e,'history',lambda:[dict(at='then',count=1,before=1,after=3,delta=2,methods=['A','B'])]):
            self.assertIsNone(agent.receipt(e)['receipt']['delta'])
    def test_schedule(self):
        with patch.object(agent.reports,'live',return_value=True):
            self.assertFalse(agent.run(e,['preference'])['enabled'])
            for value in ('on','on','off'):
                self.assertEqual(agent.run(e,['setHighlight',value])['enabled'],value=='on')
            self.assertFalse(agent.run(e,['preference'])['enabled'])
