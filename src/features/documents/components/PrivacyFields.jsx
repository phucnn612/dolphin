import { useEffect, useState } from 'react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '@/shared/config/firestore';
import { useAuth } from '@/features/auth/hooks/useAuth';

const same = (a, b) => a.shortId === b.shortId && a.name.toLowerCase() === b.name.toLowerCase();

/** Who may see a file, and whether they may download it. */
export default function PrivacyFields({ value, onChange, disabled }) {
  const { currentUser } = useAuth();
  const [friends, setFriends] = useState([]);
  const [friendId, setFriendId] = useState('');
  const [name, setName] = useState('');
  const [shortId, setShortId] = useState('');
  const [problem, setProblem] = useState('');
  const chosen = value.audience === 'chosen';

  useEffect(() => {
    let live = true;
    getDocs(query(collection(db, 'friendships'), where('userId', '==', currentUser.uid)))
      .then(snapshot => live && setFriends(snapshot.docs.map(d => ({ id: d.id, ...d.data() }))))
      .catch(error => console.error('Friends could not be read:', error));
    return () => { live = false; };
  }, [currentUser.uid]);

  const set = change => onChange({ ...value, ...change });
  const add = person => {
    if (!value.viewers.some(v => same(v, person))) set({ viewers: [...value.viewers, person] });
    setProblem('');
  };
  const addFriend = () => {
    const friend = friends.find(f => f.id === friendId);
    if (!friend) return setProblem('Chọn một người bạn trước.');
    add({ name: friend.friendName, shortId: friend.friendShortId });
    setFriendId('');
  };
  const addTyped = () => {
    if (!name.trim() || !/^\d{4}$/.test(shortId.trim())) return setProblem('Nhập họ tên và ID 4 chữ số.');
    add({ name: name.trim(), shortId: shortId.trim() });
    setName(''); setShortId('');
  };
  // Enter adds the person; it must not submit the form around these fields.
  const onEnter = event => { if (event.key === 'Enter') { event.preventDefault(); addTyped(); } };
  const radio = (field, option, label) => (
    <label className="doc-choice">
      <input type="radio" name={field} checked={value[field] === option} onChange={() => set({ [field]: option })} />
      {label}
    </label>
  );

  return (
    <fieldset className="doc-privacy" disabled={disabled}>
      <legend>Ai được xem</legend>
      {radio('audience', 'all', 'Mọi người đã đăng nhập')}
      {radio('audience', 'chosen', 'Riêng tư: chỉ tôi và người được chọn')}
      {chosen && <div className="doc-people">
        {friends.length > 0 && <div className="doc-add">
          <select aria-label="Bạn bè" value={friendId} onChange={e => setFriendId(e.target.value)}>
            <option value="">Chọn từ bạn bè…</option>
            {friends.map(f => <option key={f.id} value={f.id}>{f.friendName} #{f.friendShortId}</option>)}
          </select>
          <button type="button" className="button-secondary" onClick={addFriend}>Thêm</button>
        </div>}
        <div className="doc-add">
          <input aria-label="Họ tên người được xem" placeholder="Họ tên" value={name} onChange={e => setName(e.target.value)} onKeyDown={onEnter} />
          <input aria-label="ID 4 chữ số" placeholder="ID" inputMode="numeric" maxLength={4} className="doc-short-id" value={shortId} onChange={e => setShortId(e.target.value)} onKeyDown={onEnter} />
          <button type="button" className="button-secondary" onClick={addTyped}>Thêm</button>
        </div>
        {problem && <p role="alert" className="doc-error">{problem}</p>}
        {value.viewers.length ? <ul className="doc-chips">
          {value.viewers.map(v => <li key={v.shortId + v.name}>
            {v.name} #{v.shortId}
            <button type="button" aria-label={`Bỏ ${v.name}`} onClick={() => set({ viewers: value.viewers.filter(x => x !== v) })}>×</button>
          </li>)}
        </ul> : <p className="doc-note">Chưa chọn ai: chỉ mình bạn xem được.</p>}
      </div>}

      <p className="doc-legend">Người xem được phép</p>
      {radio('allowDownload', true, 'Xem và tải về')}
      {radio('allowDownload', false, 'Chỉ xem')}
      {!value.allowDownload && <p className="doc-note">Nút tải về bị ẩn, nhưng người xem vẫn có thể chụp màn hình.</p>}
    </fieldset>
  );
}
