package redisenv

import "testing"

func TestOptions(t *testing.T) {
	cases := []struct {
		name, url, addr, want string
		wantErr               bool
	}{
		{name: "url wins", url: "redis://u:p@a:1/0", addr: "b:2", want: "a:1"},
		{name: "addr fallback", addr: "redis:6379", want: "redis:6379"},
		{name: "neither", wantErr: true},
		{name: "bad url", url: "::", wantErr: true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Setenv("REDIS_URL", c.url)
			t.Setenv("REDIS_ADDR", c.addr)
			opts, err := Options()
			if c.wantErr {
				if err == nil {
					t.Fatalf("want error, got %+v", opts)
				}
				return
			}
			if err != nil || opts.Addr != c.want {
				t.Fatalf("got %v, %v; want addr %s", opts, err, c.want)
			}
		})
	}
}
