"""Single-writer background training; only validated artifacts replace the active file."""
from __future__ import annotations
import json, math, os, shutil, tempfile, threading, uuid
from file_lock import acquire
from readiness import dataset_readiness, clean_measurements
from datetime import datetime, timezone
from pathlib import Path
import joblib
from feature_schema import SERVER_NAMES, build_training_rows, server_matrix
from evaluation import selected_methods
from modeling import train_and_evaluate
from predict import Predictor

class BusyError(RuntimeError): pass

def now(): return datetime.now(timezone.utc).isoformat()

class ModelJobs:
    def __init__(self, model_path, min_rows=30):
        self.path = Path(model_path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.candidate = self.path.with_name('pending-model.joblib')
        self.history = self.path.with_name('training-history.json')
        self.previous = self.path.with_name('previous.joblib')
        self.previous_info = Predictor(self.previous)
        self.state_path = self.path.with_name('training-job.json')
        self.min_rows = min_rows
        # Recover abandoned tasks, but do not interfere with another live process.
        try:
            lease = self._lease()
        except BusyError: return
        try:
            state = self.status()['job']
            if state and state['status'] in ('queued','running'):
                self._save({**state,'status':'failed','error':'Обучение прервано перезапуском сервиса','finished_at':now()})
        finally: lease.close()

    def _lease(self):
        try: return acquire(self.path.with_name('training.lock'))
        except BlockingIOError:
            raise BusyError('Обучение или смена модели уже выполняется')

    def _save(self, state):
        temporary = self.state_path.with_suffix('.tmp')
        temporary.write_text(json.dumps(state,ensure_ascii=False)); temporary.chmod(0o600)
        with temporary.open('r+b') as file: os.fsync(file.fileno())
        os.replace(temporary,self.state_path)
        if state['status'] in ('succeeded','failed','review'):
            entries = self._history()
            row = {key: state.get(key) for key in ('id','source','status','finished_at','model_version','horizon_minutes')}
            report = state.get('report') or {}
            row['algorithm'] = report.get('selected_model')
            row['has_study'] = bool(report.get('ranking'))
            row['rmse'] = report.get('models', {}).get(row['algorithm'], {}).get('rmse')
            row['baseline_rmse'] = report.get('baseline', {}).get('rmse')
            entries = [row] + [e for e in entries if e['id'] != state['id']]
            temp = self.history.with_suffix('.tmp')
            temp.write_text(json.dumps(entries[:100]), encoding='utf-8')
            os.replace(temp, self.history)

    def _history(self):
        try: return json.loads(self.history.read_text(encoding='utf-8'))
        except FileNotFoundError: return []

    def status(self):
        try: state = json.loads(self.state_path.read_text())
        except FileNotFoundError: state = None
        previous = self.previous_info.info() if self.previous.exists() else {}
        return {'job':state, 'history': self._history(), 'rollback_available':previous.get('status')=='ready',
                'previous_version':previous.get('model_version')}

    def submit(self, records, source, model_version=None, horizon_minutes=15, *, review=False, methods=None):
        methods = selected_methods(methods)
        if source not in ('real','simulator','unknown'): raise ValueError('Неверный источник данных')
        if not isinstance(records,list) or len(records)>20000: raise ValueError('Нужен массив до 20000 измерений')
        if horizon_minutes not in (15, 20): raise ValueError('Горизонт должен быть 15 или 20 минут')
        # Unknown legacy data is never implicitly labelled real.
        selected = [r for r in records if isinstance(r,dict) and r.get('data_source','unknown')==source]
        lease = self._lease()
        identifier = uuid.uuid4().hex
        state = {'methods':methods,'review':review,'id':identifier,'model_version':model_version or identifier,'status':'queued','source':source,'horizon_minutes':horizon_minutes,'measurement_count':len(selected),'created_at':now(),'error':None}
        try:
            self._save(state)
            thread = threading.Thread(target=self._train,args=(selected,state,lease),daemon=True)
            thread.start()
        except BaseException: lease.close(); raise
        return state

    def _train(self, records, state, lease):
        try:
            state = {**state,'started_at':now()}
            def progress(stage):
                self._save({**state, 'status': 'running', 'stage': stage})
            progress('prepare')
            readiness = dataset_readiness(records, state['source'], state['horizon_minutes'])
            if state['source'] == 'real' and not readiness['ready']:
                raise ValueError('; '.join(readiness['reasons']))
            valid, _, _ = clean_measurements(records, state['source'])
            rows = build_training_rows(valid, state['horizon_minutes'])
            with tempfile.TemporaryDirectory(prefix='candidate-',dir=self.path.parent) as folder:
                report = train_and_evaluate(rows,folder,self.min_rows,state['model_version'],state['source'],state['horizon_minutes'],
                                            methods=state['methods'], progress=progress)
                progress('check')
                state = {**state, 'report':report}
                # Keep the complete study even if a real candidate fails admission.
                shutil.copyfile(Path(folder)/'training_metrics.json',self.path.parent / ('study-' + state['id'] + '.json'))
                if state['source'] == 'real' and not report['beats_baseline']:
                    raise ValueError('Кандидат не улучшает RMSE базового прогноза минимум на 5%; действующая модель сохранена')
                candidate = Path(folder)/'model.joblib'
                artifact = joblib.load(candidate)
                predicted = artifact['model'].predict(server_matrix(rows[:2],state['horizon_minutes'])[0])
                if artifact['feature_names'] != SERVER_NAMES or any(not math.isfinite(float(v)) or not 0<=float(v)<=20000 for v in predicted):
                    raise ValueError('Новая модель не прошла проверку прогнозов')
                artifact['training_report'] = {**report,'source':state['source'],'measurement_count':len(records),'readiness':readiness}
                joblib.dump(artifact,candidate)
                with candidate.open('r+b') as file: os.fsync(file.fileno())
                export_dir = self.path.parent / ('edge-' + state['id'])
                export_dir.mkdir(exist_ok=True)
                for name in ('edge-model.json', 'edge_model.hpp', 'edge-golden.json'):
                    shutil.copyfile(Path(folder)/name, export_dir/name)
                os.replace(candidate, self.candidate)
                state = {**state,'status':'review','finished_at':now(),'report':artifact['training_report']}
                if not state['review'] and self.path.exists():
                    active = Predictor(self.path)._load_if_needed()
                    if active.get('data_source') != state['source'] or active.get('horizon_minutes',15)!=state['horizon_minutes']:
                        raise ValueError('Автоматическая замена модели другого источника или горизонта запрещена')
                    import numpy as np
                    matrix,target = server_matrix(rows[-report['test_rows']:],state['horizon_minutes'])
                    predictions = active['model'].predict(np.asarray(matrix)[:,:len(active['feature_names'])])
                    old_rmse = np.sqrt(np.mean((np.asarray(target)-predictions)**2))
                    if not math.isfinite(old_rmse) or old_rmse < report['models'][report['selected_model']]['rmse']:
                        raise ValueError('На контрольном интервале действующая модель лучше кандидата или сравнение невозможно')
                if state['review']:
                    self._save(state)
                else:
                    self._promote(state)
        except Exception as exc:
            # Input/model errors are safe to surface; no request credentials are accepted here.
            message = str(exc)
            if 'insufficient' in message:
                message = 'Недостаточно истории для обучения: '+message
            self._save({**state,'status':'failed','finished_at':now(),'error':message[:500]})
        finally: lease.close()

    def _promote(self, state):
        if self.path.exists():
            backup = self.previous.with_suffix('.tmp')
            shutil.copyfile(self.path,backup)
            with backup.open('r+b') as file: os.fsync(file.fileno())
            os.replace(backup,self.previous)
        os.replace(self.candidate,self.path)
        self._save({**state,'status':'succeeded','activated_at':now()})

    def activate(self, identifier):
        lease = self._lease()
        try:
            state = self.status()['job']
            if not state or state['status'] != 'review' or state['id'] != identifier or not self.candidate.exists():
                raise ValueError('Кандидат больше не доступен. Обновите список.')
            if Predictor(self.candidate).info().get('model_version') != state['model_version']:
                raise ValueError('Версия кандидата не совпадает с заданием')
            self._promote(state)
            return self.status()
        finally: lease.close()

    def rollback(self):
        lease = self._lease()
        try:
            if not self.previous.exists(): raise ValueError('Предыдущая модель отсутствует')
            # Validate before touching the working artifact.
            Predictor(self.previous)._load_if_needed()
            temporary = self.path.with_suffix('.rollback')
            shutil.copyfile(self.path,temporary)
            staged = self.path.with_suffix('.restore')
            shutil.copyfile(self.previous,staged)
            os.replace(temporary,self.previous)
            os.replace(staged,self.path)
            return {'status':'ready','model':Predictor(self.path).info()}
        finally: lease.close()
